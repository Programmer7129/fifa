import { HALF_L, HALF_W, GOAL, BALL_R, clamp, lerp, hyp, wrap } from './constants.js';
import { rollSolve, lobSolve, shotSolve, setRoll } from './ball.js';
import { TUNE } from './tune.js';

const SHOTS = new Set(['shot', 'finesse', 'chip']);

/** Start a kick. The ball leaves after a short wind-up, once it is within reach of the foot. */
export function startKick(m, p, act) {
  if (p.pending || m.owner !== p) return;
  const shot = SHOTS.has(act.type), wait = p.hands ? 0.14 : shot ? 0.15 : (act.type === 'lob' ? 0.09 : 0.06) + 0.05 * act.power; // a bigger swing takes longer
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

/** What the bar means, 0..1: metres a lofted ball carries, and which man you meant. */
export const lobReach = (P) => 11 + 47 * P;
const passReach = (P) => 6 + 36 * P;

/** The team-mate you mean: the one the stick points at, and of men on a similar line the one that suits the power. */
export function pickTarget(m, p, dx, dz, kind, P = 0.3) {
  const throwIn = m.phase === 'restart' && m.restart.type === 'throwin';
  const max = throwIn ? 24 : kind === 'pass' ? 46 : 62, dir = m.teams[p.team].dir, line = m.offsideOn ? m.offsideLine(p.team) : 99;
  const want = kind === 'lob' ? lobReach(P) : passReach(P), per = (kind === 'lob' ? 0.6 : 0.45), l = hyp(dx, dz) || 1; let best = null, bs = 1e9;
  for (const q of m.active(p.team)) {
    if (q === p) continue;
    const ex = q.x + q.vx * 0.3 - p.x, ez = q.z + q.vz * 0.3 - p.z, d = hyp(ex, ez);
    if (d < 2 || d > max || (kind === 'lob' && d < 7)) continue;
    const ang = Math.acos(clamp((ex * dx + ez * dz) / (d * l), -1, 1)) * 57.3;
    if (ang > (d < 8 ? 65 : 48)) continue;
    let s = ang + Math.abs(d - want) * per + (q.role === 'GK' ? 14 : 0);
    if (q.x * dir > line + 0.4) s += 6;
    if (s < bs) { bs = s; best = q; }
  }
  return best;
}

/** Seconds for a man to cover d metres from a speed of v0 along the way, given his top speed. */
export function runTime(d, v0, top) {
  let t = d / top + 0.2; const k = 0.42;
  for (let i = 0; i < 5; i++) t = (d + (top - v0) * k * (1 - Math.exp(-t / k))) / top;
  return t;
}

/**
 * A through ball goes to a place, not to a man. Look at every runner, send him on towards goal, and
 * take the one whose patch of grass the stick points at. Then weight the ball so that both get there together.
 */
/** Seconds the ball is ahead of the quickest opponent to any part of its way there. Below zero, somebody cuts it out. */
export function laneSlack(m, team, plan) {
  const b = m.ball, { x, z, D, v0, va } = plan, a = Math.max(0.05, (v0 * v0 - va * va) / (2 * Math.max(1, D))); let s = 9;
  for (const o of m.teams[1 - team].players) {
    if (o.off || o.state === 'down') continue; const top = 6.2 + o.pace * 3.2;
    for (let i = 1; i <= 7; i++) {
      const f = i / 8, d1 = D * f, X = b.x + (x - b.x) * f, Z = b.z + (z - b.z) * f, dx = X - o.x, dz = Z - o.z, d = hyp(dx, dz); if (d > 14) continue;
      const t = (v0 - Math.sqrt(Math.max(0.01, v0 * v0 - 2 * a * d1))) / a;
      s = Math.min(s, runTime(Math.max(0, d - 0.75), Math.max(0, (o.vx * dx + o.vz * dz) / (d || 1)), top) + 0.12 - t);
    }
  }
  return s;
}

const BENDS = [0, 0.3, -0.3, 0.6, -0.6];
export function pickThrough(m, p, dx, dz, P = 0.3, only = null) {
  const dir = m.teams[p.team].dir, b = m.ball, line = m.offsideOn ? m.offsideLine(p.team) : 99, a = Math.atan2(dz, dx);
  let best = null, bs = 1e9;
  for (const q of only ? [only] : m.active(p.team)) {
    if (q === p || q.role === 'GK') continue;
    const d0 = hyp(q.x - b.x, q.z - b.z); if (!only && (d0 < 3 || d0 > 45)) continue;
    // mostly at the goal, bent the way you are pointing; out wide he goes down the line rather than off the pitch
    let hx = dir * 0.85 + Math.cos(a) * 0.5, hz = Math.sin(a) * 0.5 - (q.z / HALF_W) * 0.22; const h = hyp(hx, hz) || 1; hx /= h; hz /= h;
    const top = (6.2 + q.pace * 3.2) * TUNE.sprint * m.teams[q.team].level.pace;
    const [nx, nz] = [hx, hz];
    for (const bend of BENDS) {
      hx = nx * Math.cos(bend) - nz * Math.sin(bend); hz = nx * Math.sin(bend) + nz * Math.cos(bend); if (hx * dir < 0.35) continue;
      const run0 = Math.max(0, q.vx * hx + q.vz * hz); let x, z, t, D, va = 6, v0 = 20;
      const at = (run) => {
        x = q.x + hx * run; z = clamp(q.z + hz * run, -HALF_W + 1.5, HALF_W - 1.5);
        const end = Math.max(q.x * dir, HALF_L - (Math.abs(z) < 18 ? 10 : 4)); x = clamp(x * dir, -HALF_L + 3, end) * dir; // not all the way to the keeper
        if (!only) { const pa = Math.atan2(z - b.z, x - b.x), turn = clamp(wrap(a - pa), -0.3, 0.3) * 0.4, r = hyp(x - b.x, z - b.z); x = clamp(b.x + Math.cos(pa + turn) * r, -HALF_L + 3, HALF_L - 4); z = clamp(b.z + Math.sin(pa + turn) * r, -HALF_W + 1.5, HALF_W - 1.5); }
        D = hyp(x - b.x, z - b.z); t = runTime(hyp(x - q.x, z - q.z), run0, top);
      };
      // how far on would he meet a ball that has slowed to his own pace? That is the natural weight: less and it is
      // nearer his feet and firmer, more and it is further into the space for him to chase
      let lo = 2, hi = 24; for (let i = 0; i < 6; i++) { const run = (lo + hi) / 2; at(run); if (rollSolve(D, top * 0.92).t > t) lo = run; else hi = run; }
      at(clamp(lo * (0.5 + 1.1 * P), 3.5, 28));
      lo = 2.5; hi = 10.5; for (let i = 0; i < 7; i++) { va = (lo + hi) / 2; const k = rollSolve(D, va); v0 = k.v0; if (k.t > t && k.v0 < 28) lo = va; else hi = va; }
      const plan = { q, x, z, hx, hz, va, t, D, v0 }, cut = laneSlack(m, p.team, plan);
      const off = Math.abs(wrap(Math.atan2(z - b.z, x - b.x) - a)) * 57.3; if (!only && off > 50) continue;
      const s = off + Math.abs(bend) * 9 + clamp(0.25 - cut, 0, 1) * 26 - clamp(headStart(m, p.team, plan), -0.5, 0.5) * 6 + (q.x * dir > line + 0.3 ? 25 : 0) - (q.runT > 0 ? 6 : 0) - (q.role === 'FW' ? 4 : 0) + Math.max(0, (b.x - x) * dir) * 1.5;
      if (s < bs) { bs = s; best = plan; best.cut = cut; }
    }
  }
  return best;
}

/** Seconds by which the runner beats the nearest opponent (the keeper too) to where a through ball is going. */
export function headStart(m, team, plan) {
  let s = 9;
  for (const o of m.teams[1 - team].players) {
    if (o.off) continue;
    const dx = plan.x - o.x, dz = plan.z - o.z, d = hyp(dx, dz), top = 6.2 + o.pace * 3.2;
    s = Math.min(s, runTime(Math.max(0, d - 0.8), Math.max(0, (o.vx * dx + o.vz * dz) / (d || 1)), top) + 0.15 - plan.t);
  }
  return s;
}

/** Where a lofted ball comes down: at your man, pulled short or pushed beyond him by how long you held it. */
export function aimLob(m, p, dx, dz, P, q) {
  const b = m.ball, l = hyp(dx, dz) || 1, dir = m.teams[p.team].dir, gx = m.goalX(p.team);
  if (!q) return { x: b.x + (dx / l) * lobReach(P), z: b.z + (dz / l) * lobReach(P), D: lobReach(P), over: 0, cross: false };
  const D = hyp(q.x - b.x, q.z - b.z), cross = Math.abs(b.z) > 13 && b.x * dir > 24 && hyp(gx - q.x, q.z) < 22, free = 1 - 0.55 * TUNE.passAssist;
  const extra = clamp((lobReach(P) - D) * free, cross ? -4 : -8, cross ? 5 : 11), t = 0.9 + D * 0.03;
  const x = q.x + q.vx * t * 0.7 + (cross ? dir * 0.8 : 0), z = q.z + q.vz * t * 0.7, r = hyp(x - b.x, z - b.z) || 1;
  return { x: x + ((x - b.x) / r) * extra, z: z + ((z - b.z) / r) * extra, D, over: P - (D - 11) / 47, cross };
}

/**
 * A ground pass always has enough on it to get there. The exception is a really light tap at someone far away,
 * which dies on the way so that he has to come and get it.
 */
export function reachOf(d, hold) {
  const need = 0.02 + clamp((d - 8) / 26, 0, 1) * 0.06 * TUNE.tapShort;
  return hold >= need ? 1 : lerp(0.55, 0.92, hold / need);
}
/** How fast it should still be going when it gets to him: a stroked pass, a firm one, or one fizzed at him. */
export const passPace = (P) => 2.8 + 10.6 * P ** 0.88;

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

  const plan = type === 'through' && !p.hands ? pickThrough(m, p, dx, dz, power, act.target && !act.target.off ? act.target : null) || pickThrough(m, p, dx, dz, power) : null;
  // no way through along the ground, but he would win the race to it: dinked over the man in the way
  const dink = human && plan && !header && plan.cut < -0.1 && plan.D > 12 && TUNE.passAssist > 0.2 && headStart(m, p.team, plan) > 0;
  const lofted = type === 'lob' || act.lofted || dink || (p.hands && type === 'through');
  const q = plan ? plan.q : act.target && !act.target.off ? act.target : pickTarget(m, p, dx, dz, type === 'pass' ? 'pass' : 'lob', power);
  const sigma = 0.02 * loose * (1.6 - p.pass), a0 = r.gauss() * sigma;
  const spun = (x, z) => [b.x + (x - b.x) * Math.cos(a0) - (z - b.z) * Math.sin(a0), b.z + (x - b.x) * Math.sin(a0) + (z - b.z) * Math.cos(a0)];
  const inside = (x, z) => [clamp(x, -HALF_L + 1, HALF_L - 1), clamp(z, -HALF_W + 0.8, HALF_W - 0.8)];

  if (lofted) {
    let x, z, angle, back = 26, drop = q ? 0.6 : 0.2, cross = false;
    if (plan) { ({ x, z } = plan); angle = 0.62; back = 40; drop = 0.3; [x, z] = [lerp(b.x, x, 0.86), lerp(b.z, z, 0.86)]; } // over the top: drops short of him and sits up
    else if (human && !restart) {
      const L = aimLob(m, p, dx, dz, power, q); ({ x, z, cross } = L);
      angle = clamp((cross ? 0.5 : 0.86 - L.D * 0.007) - L.over * 0.45, 0.33, 0.95); // floated when you hold back, driven when you lean on it
    } else {
      cross = restart === 'corner' || (Math.abs(b.z) > 13 && b.x * dir > 24 && (!q || hyp(gx - q.x, q.z) < 22));
      const D = q ? hyp(q.x - b.x, q.z - b.z) : lobReach(power); angle = restart === 'throwin' ? 0.5 : cross ? 0.46 : clamp(0.86 - D * 0.007, 0.5, 0.8); let t = 1.3;
      if (q) for (let i = 0; i < 3; i++) { x = q.x + q.vx * Math.min(t, 1.6) * 0.75 + (cross ? dir * 0.8 : 0); z = q.z + q.vz * Math.min(t, 1.6) * 0.75; t = lobSolve(b, x, z, 0.6, angle, 20).t; }
      else { x = b.x + dx * D; z = b.z + dz * D; }
      if (q && human && restart !== 'throwin') { const e = clamp((lobReach(power) - D) * 0.3, -4, 6), g = hyp(x - b.x, z - b.z) || 1; x += ((x - b.x) / g) * e; z += ((z - b.z) / g) * e; }
    }
    if (cross) { back = 8; drop = 1.7; }
    const cap = restart === 'throwin' ? 24 : 70, d = hyp(x - b.x, z - b.z); if (d > cap) { x = lerp(b.x, x, cap / d); z = lerp(b.z, z, cap / d); }
    const s = d * sigma * 0.9; [x, z] = inside(x + r.gauss() * s, z + r.gauss() * s);
    return launch(m, p, lobSolve(b, x, z, drop, angle, back), { receiver: q, pass: !!q, lead: plan ? { x: plan.x, z: plan.z } : null, land: { x, z } }, 0.45 + power * 0.4, header);
  }

  // along the ground
  let x, z, va = 2;
  if (plan) { ({ x, z, va } = plan); va *= TUNE.passSpeed; q.runT = 2.2; } else if (q) {
    const D = hyp(q.x - b.x, q.z - b.z); let t = 0.6;
    va = (human ? passPace(power) : 5.6) * TUNE.passSpeed;
    for (let i = 0; i < 4; i++) { const k = Math.min(t, 1.1) * 0.9; x = q.x + q.vx * k; z = q.z + q.vz * k; t = rollSolve(hyp(x - b.x, z - b.z), va).t; }
    if (human && !restart) {
      // aim a touch to one side of him and it goes to that side
      const pa = Math.atan2(z - b.z, x - b.x), side = clamp(wrap(Math.atan2(dz, dx) - pa), -0.35, 0.35) * (0.55 - 0.3 * TUNE.passAssist), g = hyp(x - b.x, z - b.z); x = b.x + Math.cos(pa + side) * g; z = b.z + Math.sin(pa + side) * g;
      const f = reachOf(D, hold); if (f < 1) { x = lerp(b.x, x, f); z = lerp(b.z, z, f); va = 0.4; }
    }
  } else { const d = 8 + power * 30; x = b.x + dx * d; z = b.z + dz * d; }
  [x, z] = inside(...spun(x, z));
  const d = hyp(x - b.x, z - b.z) || 1, info = { receiver: q, pass: !!q, lead: plan ? { x, z } : null };
  if (p.hands || header) { // roll it out, or nod it down
    const k = lobSolve(b, x, z, 0.3, restart === 'throwin' ? 0.3 : 0.14, 0), c = Math.min(1, (header ? 13 : 24) / hyp(k.vx, k.vz));
    k.vx *= c; k.vz *= c; return launch(m, p, k, info, 0.35, header);
  }
  const v = clamp(rollSolve(d, va).v0 * (1 + r.gauss() * 0.02 * loose), 3, 32);
  launch(m, p, { vx: ((x - b.x) / d) * v, vy: 0, vz: ((z - b.z) / d) * v }, info, clamp(v / 30, 0.2, 0.85), header);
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
