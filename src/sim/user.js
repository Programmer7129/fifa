import { HALF_L, clamp, hyp } from './constants.js';
import { startKick, pickTarget, pickThrough, aimLob } from './kicks.js';
import { press } from './ai.js';
import { TUNE } from './tune.js';

export const makeUser = (team) => ({ team, player: null, charge: null, support: false, rush: false, next: null, target: null, locked: false, flick: null, spot: null, tk: null, att: false });

export const emptyInput = () => ({ x: 0, z: 0, rx: 0, rz: 0, sprint: false, jockey: false, l1: false, r1: false, held: {}, pressed: {}, released: {} });

const ACTIONS = ['pass', 'shoot', 'lob', 'through'];
/** Seconds to fill the bar. */
export const fillTime = (a) => (a === 'shoot' ? TUNE.shotFill : TUNE.passFill);

export function driveUsers(m, inputs, dt) {
  m.users.forEach((u, i) => drive(m, u, inputs[i] || emptyInput(), dt));
}

function drive(m, u, inp, dt) {
  u.support = false; u.rush = false; u.target = null; u.locked = false; u.spot = null;
  if (m.phase !== 'play' && m.phase !== 'restart') { u.charge = null; return; }
  const own = m.owner, mates = m.active(u.team).filter((p) => p.role !== 'GK' || p === own);
  if (!u.player || u.player.off || (u.player.role === 'GK' && own !== u.player)) u.player = bestDefender(m, u, mates);

  // A pass is on its way to one of ours: he is the user's man and he is locked on to it. Nothing the stick
  // does can pull him off the ball until it is under control. The stick only says where to go next.
  const coming = !own && m.phase === 'play' && m.receiver?.team === u.team ? m.receiver : null;
  if (coming) { u.player = coming; u.locked = true; }

  // With the ball, or first to a loose one, the buttons pass and shoot. Otherwise Circle tackles and Square slides.
  // A ball in the air is nobody's to tackle: Circle heads or hooks it away, Square lofts it.
  u.air = !own && !coming && m.phase === 'play' && inAir(m);
  const attacking = own ? own.team === u.team : !!coming || m.phase !== 'play' ? (own || coming || m.poss === u.team) : u.air || firstToIt(m, u, mates);
  u.att = !!attacking;
  const ours = own?.team === u.team; u.next = ours || coming ? null : nextMan(m, u, mates);
  const inPlay = m.phase === 'play';
  if (!ours && !coming && inPlay) switching(m, u, inp, mates, dt); else { u.since = 9; u.away = 0; }

  const p = u.player, mag = Math.min(1, hyp(inp.x, inp.z)), w = p.wish;
  const aim = mag > 0.2 ? [inp.x, inp.z] : [Math.cos(p.dir), Math.sin(p.dir)];

  p.stick = { x: inp.x, z: inp.z, mag }; p.prep = !!u.charge && own === p; // his first touch goes where the stick says
  if (u.locked) meet(m, p);
  else if (p.queued && !own && inPlay && attack(m, p)) { /* he has been told to kick it: he goes to it */ }
  else if (mag > 0.12) Object.assign(w, { x: inp.x, z: inp.z, mag, sprint: inp.sprint, face: null });
  else if (own || !loose(m, p)) w.mag = 0;

  if (own === p) {
    if (!inPlay && mag > 0.2) p.dir = Math.atan2(inp.z, inp.x);
    if (p.hands && inPlay) keeperHolds(m, p, w, dt);
    if (!inPlay && m.phaseT > 14) startKick(m, p, { type: m.restart.type === 'penalty' ? 'shot' : 'pass', dx: Math.cos(p.dir), dz: Math.sin(p.dir), power: 0.4, hold: 0.3, human: true });
    p.shield = inp.jockey && inPlay && !p.hands; p.close = inp.r1 && inPlay && !p.shield && u.charge?.a !== 'shoot';
    if (p.shield) { w.sprint = false; w.mag = Math.min(w.mag, 0.8); }
    if (p.close) w.sprint = false;
    if (inp.pressed.rs || inp.pressed.skill) u.flick = { a: inp.pressed.rs ? Math.atan2(inp.rz, inp.rx) : Math.atan2(aim[1], aim[0]), t: 0.22 };
    if (u.flick && ((u.flick.t -= dt) < 0 || m.doSkill(p, u.flick.a))) u.flick = null;
  } else u.flick = null;

  if (!attacking && inPlay) return defend(m, u, p, inp, mag, dt);

  // on the ball, or waiting for it: press to charge, let go to kick
  if (inp.pressed.l1 && own === p && inPlay) sendRunner(m, p);
  for (const a of ACTIONS) if (inp.pressed[a]) u.charge = { a, t: 0 };
  const c = u.charge;
  if (own === p && (!c || c.a !== 'shoot')) {
    const P = c ? clamp((c.t + dt) / fillTime(c.a), 0, 1) : 0.25;
    if (c?.a === 'through' && !p.hands && inPlay) {
      const plan = pickThrough(m, p, aim[0], aim[1], P);
      if (plan) { u.target = plan.q; u.spot = plan; plan.q.runT = Math.max(plan.q.runT, 0.5); plan.q.runTo = plan; } // he sees it coming and starts to go
    } else {
      u.target = pickTarget(m, p, aim[0], aim[1], c && c.a !== 'pass' ? 'lob' : 'pass', P);
      if (c?.a === 'lob' && inPlay) u.spot = aimLob(m, p, aim[0], aim[1], P, u.target);
    }
  }
  if (!c) return;
  c.t += dt;
  const full = fillTime(c.a);
  if (!inp.released[c.a] && inp.held[c.a] && c.t < full) return;
  u.charge = null;
  let type = c.a === 'shoot' ? (inp.r1 ? 'finesse' : inp.l1 ? 'chip' : 'shot') : c.a;
  const dir = m.teams[u.team].dir; let [ax, az] = aim;
  if (type === 'shot' && (ax * dir < -0.7 || m.ball.x * dir < -16)) { // struck away from goal, or from deep in his own half: get rid
    type = 'clear'; if (m.ball.x * dir < -16 && ax * dir < 0.35) { ax = 0.6 * dir; az = 0.8 * (Math.sign(az) || Math.sign(m.ball.z) || 1); } // never across his own goal
  }
  const act = { type, dx: ax, dz: az, power: clamp(c.t / full, 0.02, 1), hold: c.t, human: true, lofted: c.a === 'through' && inp.l1 };
  if (own === p) startKick(m, p, { ...act, target: c.a === 'shoot' ? null : u.target });
  else if (!own) p.queued = { ...act, t: 1.4 }; // first time, as soon as it arrives
}

/** Loose and off the ground, with the bounce or two after it, so the buttons do not change under your thumb. */
function inAir(m) { const b = m.ball; return !m.receiver && (b.y > 0.9 || (m.path[8]?.y ?? 0) > 0.7); }

/** Run on to a loose ball he has been told to hit first time. */
function attack(m, p) {
  const n = m.intercept(p), dx = n.x - p.x, dz = n.z - p.z, d = hyp(dx, dz); if (n.t > 2.2 || d > 9) return false;
  Object.assign(p.wish, { x: dx, z: dz, mag: d < 0.12 ? 0 : clamp(d / 1.1, 0.35, 1), sprint: d > 1.5 && n.t < d / 5 + 0.3, face: null }); return true;
}

function firstToIt(m, u, mates) {
  if (m.receiver) return m.receiver.team === u.team;
  let us = 1e9, them = 1e9; for (const p of mates) us = Math.min(us, m.intercept(p).t); for (const p of m.active(1 - u.team)) them = Math.min(them, m.intercept(p).t);
  return us <= them + (u.att ? 0.15 : -0.1); // a little stickiness, so it does not flicker
}

/** Take the receiver to the ball and time the swing of a first-time kick. */
function meet(m, p) {
  const n = m.meetPoint(p), dx = n.x - p.x, dz = n.z - p.z, d = hyp(dx, dz), b = m.ball, w = p.wish;
  if (m.leadTo) { // sent into space: he goes, flat out if he has to, otherwise timing it to take the ball in his stride
    const need = d / Math.max(0.12, n.t), top = 6.2 + p.pace * 3.2;
    Object.assign(w, { x: dx, z: dz, mag: d < 0.15 ? 0 : need > 5.2 ? 1 : clamp(need / 5.8, d > 3 ? 0.8 : 0.5, 1), sprint: need > 5.2 || (n.t > 0.8 && d > 0.6 * top * n.t), face: null });
  } else Object.assign(w, { x: dx, z: dz, mag: d < 0.12 ? 0 : clamp(d / 1.2, 0.3, 1), sprint: n.t < d / 5.5 + 0.25 && d > 1.5, face: null });
  if (p.queued && !p.kick && hyp(b.x - p.x, b.z - p.z) < 1.1 + hyp(b.vx - p.vx, b.vz - p.vz) * 0.13) {
    const shot = /shot|finesse|chip/.test(p.queued.type); p.kick = { type: shot ? 'shot' : 'pass', t: 0, contact: 0.13, foot: 'R' };
  }
}

/** With the stick at rest the nearest man still drifts on to a loose ball by himself. */
function loose(m, p) {
  if (m.owner || m.phase !== 'play' || m.flagged.has(p)) return false;
  const n = m.intercept(p); return n.t < 1.2 && hyp(n.x - p.x, n.z - p.z) < 6;
}

function keeperHolds(m, p, w, dt) {
  p.held = (p.held || 0) + dt;
  if (!m.inBox(p.x + w.x * 0.3, p.z + w.z * 0.3, p.team)) w.mag = 0;
  if (p.held > 7) startKick(m, p, { type: 'clear', dx: m.teams[p.team].dir, dz: 0, power: 0.5 });
}

function switching(m, u, inp, mates, dt) {
  u.since = (u.since ?? 9) + dt;
  const to = (p, by) => {
    const q = u.player.queued; if (q) { p.queued = q; u.player.queued = null; } // a clearance already asked for goes with it
    (u.seen = u.since > 1 ? [] : u.seen || []).push(u.player); u.player = p; u.since = 0; u.by = by; u.charge = null; u.away = 0;
  };
  // L1 goes to whoever is best placed, then on through the others who could do something about it. If nobody else
  // could, or the game has just moved you to the right man itself, it leaves you where you are.
  if (inp.pressed.l1 && u.next && !(u.by === 'auto' && u.since < 0.3)) to(u.next, 'l1');
  if (inp.pressed.rs) { // right stick: switch towards a direction
    const l = hyp(inp.rx, inp.rz) || 1; let best = null, bs = 1e9;
    for (const p of mates) {
      if (p === u.player) continue;
      const dx = p.x - u.player.x, dz = p.z - u.player.z, d = hyp(dx, dz) || 1, c = (dx * inp.rx + dz * inp.rz) / (d * l);
      if (c > 0.5 && d * (2 - c) < bs) { bs = d * (2 - c); best = p; }
    }
    if (best) to(best, 'rs');
  }
  // follow long balls and turnovers when the current man is out of the play
  const n = bestDefender(m, u, mates.filter((p) => p !== u.player)); if (!n) return;
  const late = placed(m, u, u.player) - placed(m, u, n), loose = !m.owner;
  u.away = late > (loose ? 0.45 : 1.4) && !u.player.queued ? (u.away || 0) + dt : 0;
  if (u.away > (loose ? 0.12 : 0.3) && u.since > 0.7) to(n, 'auto');
}

function defend(m, u, p, inp, mag, dt) {
  u.charge = null;
  const b = m.ball, w = p.wish;
  p.jockey = inp.jockey;
  if (inp.jockey) w.face = Math.atan2(b.z - p.z, b.x - p.x);
  if (m.owner && !inp.jockey && !inp.held.pass && mag > 0.3) closeDown(m, p, inp, mag);
  if (inp.held.pass && m.owner) { const s = w.sprint; press(m, p, m.teams[u.team], dt, 0); w.sprint = w.sprint || s; if (mag > 0.3) { w.x += inp.x; w.z += inp.z; } }
  // Circle: a stab at the ball. Pressed a moment early it waits until he is in range; kept down, it goes in harder.
  const far = hyp(b.x + b.vx * 0.17 - p.x, b.z + b.vz * 0.17 - p.z);
  if (inp.pressed.shoot) u.tk = { t: 0, by: p };
  if (u.tk) {
    u.tk.t += dt; if (u.tk.by !== p) u.tk = null;
    else if (u.tk.done) { if (inp.held.shoot && u.tk.t > 0.17) m.harder(p); if (!inp.held.shoot || u.tk.t > 0.4) u.tk = null; }
    else if (far < 1.75 || (u.tk.t > 0.22 && far < 4)) u.tk = m.tackle(p, false) ? { t: u.tk.t, by: p, done: true } : u.tk.t > 0.4 ? null : u.tk;
    else if (u.tk.t > 0.4) u.tk = null;
  }
  if (inp.pressed.lob && p.state === 'run') m.tackle(p, true);
  u.support = inp.r1; u.rush = !!inp.held.through;
}

/**
 * Chasing the man on the ball is mostly about not overrunning him. If you are already heading his way, bend the
 * run so it ends goal side of the ball and ease off to his pace on arrival. Point elsewhere and it lets go.
 */
function closeDown(m, p, inp, mag) {
  const o = m.owner, b = m.ball, w = p.wish, dir = m.teams[p.team].dir, dx = b.x - p.x, dz = b.z - p.z, d = hyp(dx, dz) || 0.01;
  const l = hyp(inp.x, inp.z), toward = (inp.x * dx + inp.z * dz) / (l * d), k = TUNE.defAssist * clamp((9 - d) / 5, 0, 1) * clamp((toward + (d < 2.5 ? 0.9 : -0.3)) / 0.6, 0, 1);
  if (k <= 0) return;
  const gx = -dir * HALF_L - b.x, gd = hyp(gx, b.z) || 1, lead = clamp(d * 0.1, 0, 0.6), gap = d > 3 ? 1.4 : 0.7;
  const tx = b.x + o.vx * lead + (gx / gd) * gap - p.x, tz = b.z + o.vz * lead - (b.z / gd) * gap - p.z, t = hyp(tx, tz) || 0.01;
  // on arrival, run with him rather than through him
  const near = clamp(1 - t / 1.6, 0, 1), ox = o.vx / 8.5, oz = o.vz / 8.5;
  const ax = (tx / t) * (1 - near) + (ox + tx * 0.8) * near, az = (tz / t) * (1 - near) + (oz + tz * 0.8) * near;
  const x = (inp.x / l) * mag * (1 - k) + ax * k, z = (inp.z / l) * mag * (1 - k) + az * k;
  w.x = x; w.z = z; w.mag = Math.min(1, hyp(x, z)); if (near > 0.3) w.sprint = hyp(o.vx, o.vz) > 5.5;
}

function sendRunner(m, p) {
  const dir = m.teams[p.team].dir;
  const c = m.active(p.team).filter((q) => q !== p && q.role !== 'GK' && q.runT <= 0)
    .sort((a, b) => hyp(a.x - p.x - dir * 8, a.z - p.z) - hyp(b.x - p.x - dir * 8, b.z - p.z))[0];
  if (c) { c.runT = 2.6; c.runZ = c.z; c.runTo = null; m.emit('run', { p: c }); }
}

function bestDefender(m, u, mates) {
  let best = null, bs = 1e9;
  for (const p of mates) {
    const s = placed(m, u, p);
    if (s < bs) { bs = s; best = p; }
  }
  return best;
}

/** How soon he could do something about it, in seconds: getting to the ball, the right side of it, on his feet. */
function placed(m, u, p) {
  const b = m.ball, gx = -m.teams[u.team].dir * HALF_L, n = m.intercept(p), goalSide = hyp(p.x - gx, p.z) < hyp(b.x - gx, b.z) + 1;
  return n.t + (goalSide || !m.owner ? 0 : 0.7) + (p.state === 'run' ? 0 : p.state === 'tackle' ? 0.4 : 1.1);
}

/** The man L1 would give you: the best placed, or if you have him already the next who is not hopelessly far off. */
function nextMan(m, u, mates) {
  const was = u.since < 1 ? u.seen || [] : [], here = placed(m, u, u.player), c = mates.filter((p) => p !== u.player).map((p) => ({ p, s: placed(m, u, p) })).sort((a, b) => a.s - b.s);
  if (!c.length) return null;
  if (c[0].s < here - (was.includes(c[0].p) ? 0.35 : 0.1)) return c[0].p;
  return c.find((e) => e.s < here + (m.owner ? 0.9 : 0.3) && !was.includes(e.p))?.p || (m.owner && !was.length ? c[0].p : null);
}

