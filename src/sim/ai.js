import { HALF_L, HALF_W, GOAL, clamp, lerp, hyp } from './constants.js';
import { startKick, laneBlock, pickThrough, headStart } from './kicks.js';
import { TUNE } from './tune.js';

const go = (p, x, z, sprint = false, stop = 0.5) => {
  const dx = x - p.x, dz = z - p.z, d = hyp(dx, dz);
  p.wish.x = dx; p.wish.z = dz; p.wish.mag = d < stop ? 0 : clamp(d / 2.5, 0.25, 1); p.wish.sprint = sprint && d > 2; p.wish.face = null;
};

/** Where a player belongs in the team shape, given the ball and who has it. */
export function homeSpot(m, p, poss) {
  const team = m.teams[p.team], dir = team.dir, b = m.ball, adv = b.x * dir;
  if (p.role === 'GK') return { x: -dir * (HALF_L - 1.5 - clamp((adv + 10) * 0.18, 0, 9)), z: b.z * 0.04 };
  const has = poss === p.team;
  let back, front, z;
  if (has) {
    back = clamp(adv - 24, -37, 6);
    front = Math.min(clamp(adv + 20, 0, 43), m.offsideLine(p.team) - 0.7);
    z = p.w * dir * 30 + b.z * 0.1;
  } else {
    back = clamp(adv - 17, -40, -10);
    front = back + 31;
    z = p.w * dir * 22 + b.z * 0.36;
  }
  return { x: lerp(back, front, p.u) * dir, z: clamp(z, -HALF_W + 1.5, HALF_W - 1.5) };
}

export function thinkTeams(m, dt) {
  if (m.phase === 'goal') return;
  for (const team of m.teams) thinkTeam(m, team, dt);
}

function thinkTeam(m, team, dt) {
  const b = m.ball, t = team.i, dir = team.dir, own = m.owner, has = m.poss === t;
  const ps = m.active(t), user = m.users.find((u) => u.team === t);
  const live = m.phase === 'play';

  // who goes to the ball
  let chase = null, cover = null, rec = null;
  // nobody reads a pass the instant it is struck
  const caught = !own && m.lastKicker && m.lastKicker.team !== t && m.time - m.kickTime < 0.22 + team.level.react;
  if (live && !caught && (!own || own.team !== t) && !(own && own.hands)) {
    const list = ps.filter((p) => p.role !== 'GK' && !m.flagged.has(p) && p.state !== 'down')
      .map((p) => ({ p, n: m.intercept(p) })).sort((a, c) => a.n.t - c.n.t);
    rec = !own && m.receiver && m.receiver.team === t ? list.find((e) => e.p === m.receiver) : null;
    chase = rec || list[0]; cover = list.find((e) => e !== chase);
    // leave the ball to the user's man only while he is really going for it
    if (user && !rec && chase && user.player !== chase.p) {
      const mine = list.find((e) => e.p === user.player);
      const u = user.player, going = mine && (hyp(mine.n.x - u.x, mine.n.z - u.z) < 1.5 || u.vx * (mine.n.x - u.x) + u.vz * (mine.n.z - u.z) > 1);
      if (going && mine.n.t < chase.n.t + 0.35) { cover = chase; chase = mine; }
    }
  }
  const line = m.offsideLine(t);

  for (const p of ps) {
    if (p === own && p.role !== 'GK') continue;
    if (p.role === 'GK') { if (p !== own) keeper(m, p, team, dt); continue; }
    p.runT = Math.max(0, p.runT - dt); p.runCool -= dt;
    const h = homeSpot(m, p, m.poss);

    if (chase && chase.p === p) {
      if (own) press(m, p, team, dt, !user ? 1 : user.support ? 0.8 : 0.45);
      else { const n = rec ? m.meetPoint(p) : chase.n; go(p, n.x, n.z, chase.n.t > 0.35, 0.15); }
      continue;
    }
    // a second man helps the user out: on request, when the ball comes right past him, or when the user's man
    // is off the pace or on the wrong side and would otherwise leave the way to goal open
    if (user && own && own.team !== t && cover?.p === p) {
      const u = user.player, ug = hyp(u.x + dir * HALF_L, u.z), bg = hyp(b.x + dir * HALF_L, b.z), beaten = hyp(u.x - b.x, u.z - b.z) > 2.6 || ug > bg + 0.5;
      if (user.support || beaten || hyp(p.x - b.x, p.z - b.z) < 2.5) { press(m, p, team, dt, user.support ? 0.8 : beaten ? 0.45 : 0.25); continue; }
    }

    if (has) {
      let { x, z } = h;
      const runner = p.role === 'FW' || (p.role === 'MF' && p.u > 0.4);
      if (live && own && own.team === t && runner && p.runT <= 0 && p.runCool <= 0 && b.x * dir > -22) {
        p.runT = 1.2 + m.rng() * 1.3; p.runCool = 2 + m.rng() * 4; p.runZ = p.z + (m.rng() - 0.5) * 16;
      }
      if (p.runT > 0) {
        const through = !own; // ball already played: go beyond the line
        x = through ? p.x + dir * 12 : clamp(line - 0.4, 0, 46) * dir;
        z = lerp(p.runZ ?? z, 0, b.x * dir > 25 ? 0.5 : 0.1);
        if (p.runTo && p.runT > 0.3) { // his man is shaping to play it: already on the move, but not past the line yet
          const g = p.runTo, room = (line - 0.35 - p.x * dir); x = room > 1 ? Math.min(g.x * dir, line - 0.35) * dir : p.x + dir * room; z = room > 1 ? lerp(p.z, g.z, 0.8) : p.z + Math.sign(g.z - p.z) * 4;
        } else p.runTo = null;
      } else if (own && own.team === t && b.x * dir > 24 && Math.abs(b.z) > 13 && (p.role === 'FW' || p.u > 0.45)) {
        // ball is wide: attack the box
        const slot = [[9, 1], [7, -4], [12, 5], [16, -2], [18, 8]][p.k % 5];
        x = Math.min(HALF_L - slot[0], line - 0.3) * dir; z = slot[1] * -Math.sign(b.z);
      } else if (own && own.team === t && live && hyp(p.x - own.x, p.z - own.z) < 24 && hyp(p.x - h.x, p.z - h.z) < 16) {
        ({ x, z } = support(m, p, own, h, dir));
      } else if (own && hyp(p.x - own.x, p.z - own.z) < 7) { // give the man on the ball room
        x += (p.x - own.x) * 0.8; z += (p.z - own.z) * 0.8;
      }
      go(p, x, z, (p.runT > 0 && (!own || p.runTo)) || hyp(x - p.x, z - p.z) > 12); // he hangs on the last man at a run, and only bursts when the ball is coming
    } else {
      let { x, z } = h;
      const deep = b.x * dir < 5;
      if (cover && cover.p === p && own) { // second man, goal side
        const gx = -dir * HALF_L, d = hyp(gx - b.x, b.z) || 1;
        x = b.x + ((gx - b.x) / d) * 5; z = b.z - (b.z / d) * 5;
      } else {
        let best = null, bd = deep ? 11 : 7;
        for (const o of m.teams[1 - t].players) {
          if (o.off || o === own || o.role === 'GK') continue;
          const d = hyp(o.x - h.x, o.z - h.z); if (d < bd) { bd = d; best = o; }
        }
        if (best) {
          const gx = -dir * HALF_L, d = hyp(gx - best.x, best.z) || 1, w = deep ? 0.68 : 0.4, off = clamp((d - 8) * 0.17, 1.2, best.role === 'FW' ? 2 : 5); // tight near goal, a few steps off him further out
          x = lerp(x, best.x + ((gx - best.x) / d) * off, w); z = lerp(z, best.z - (best.z / d) * off, w);
        }
      }
      const gap = hyp(x - p.x, z - p.z);
      go(p, x, z, gap > 9 || (deep && gap > 4));
    }
    if (m.phase === 'restart' || m.phase === 'dead') {
      if (m.phase === 'restart' && ['corner', 'penalty'].includes(m.restart.type)) p.wish.mag = 0; else p.wish.sprint = false;
    }
  }
  if (m.phase === 'restart') for (const p of ps) m.keepLegal(p);
}

/** Shuffle a few metres off the set position to where the man on the ball can actually find him. */
function support(m, p, own, h, dir) {
  if (p.supT > m.time && p.sup) return p.sup;
  p.supT = m.time + 0.35 + m.rng() * 0.2;
  let best = h, bs = -1e9;
  for (let i = 0; i < 17; i++) {
    const a = (i / 8) * Math.PI * 2, r = i === 16 ? 0 : i < 8 ? 4.5 : 9, x = clamp(h.x + Math.cos(a) * r, -HALF_L + 3, HALF_L - 3), z = clamp(h.z + Math.sin(a) * r, -HALF_W + 2, HALF_W - 2);
    const d = hyp(x - own.x, z - own.z), s = Math.min(m.nearestOpp(p, x, z).d, 9) * 0.6 - laneBlock(m, p.team, own.x, own.z, x, z) * 2.5
      - Math.max(0, 9 - d) * 0.5 - Math.max(0, d - 20) * 0.1 + (x - own.x) * dir * 0.07 - hyp(x - p.x, z - p.z) * 0.08;
    if (s > bs) { bs = s; best = { x, z }; }
  }
  return (p.sup = best);
}

/** Close the ball carrier down from the goal side and tackle when it's on. */
export function press(m, p, team, dt, bite) {
  const o = m.owner, b = m.ball; if (!o) return;
  const human = !!m.userOf(p), s = (!human && m.seen(team.level.react)) || { x: b.x, z: b.z, vx: o.vx, vz: o.vz };
  if (!human) bite *= TUNE.pressure;
  const gx = -team.dir * HALF_L, d = hyp(p.x - b.x, p.z - b.z);
  // Nobody runs straight at the man on the ball: he is shown a few metres of grass (the middle value in real matches
  // is over 4 m) and closed right down on a cue: a loose touch, his back to goal, the touchline, or near the box.
  const l = hyp(gx - b.x, b.z) || 1, lead = clamp(d * 0.09, 0, 0.7) + (human ? 0 : team.level.react * 0.6), ox = hyp(o.x - b.x, o.z - b.z);
  const cue = ox > 1.15 || Math.cos(o.dir) * team.dir > 0.35 || Math.abs(o.z) > HALF_W - 3 || p.jumpT > m.time;
  const stand = (3.4 / TUNE.pressure) * clamp(1.25 - 0.22 * team.level.tackle, 0.85, 1.2) * clamp((l - 15) / 14, 0.42, 1);
  const gap = human ? (d > 4 ? 2 : 1.25) : p.tkGo ? 0.7 : cue ? Math.min(stand, 1.5) : stand;
  go(p, s.x + s.vx * lead + ((gx - s.x) / l) * gap, s.z + s.vz * lead - (s.z / l) * gap, human ? d > 3 || hyp(o.vx, o.vz) > 5.8 : d > gap + 2.5 || hyp(o.vx, o.vz) > 5.8, 0.1);
  if (!human && d < 7) p.wish.face = hyp(o.vx, o.vz) < 5 ? Math.atan2(b.z - p.z, b.x - p.x) : null;
  if (human || p.tackleCool > 0 || o.hands || o.skill) return; // your man only ever tackles when you tell him to
  // one decision for every touch the man takes: is the ball far enough from him, and close enough to me?
  if ((p.tkAt !== o.touches || p.tkOn !== o) && !(p.tkGo && p.jumpT > m.time && p.tkOn === o)) {
    p.tkAt = o.touches; p.tkOn = o; const lvl = team.level.tackle * bite;
    p.tkGo = m.rng() < 0.34 * lvl ? 0.05 + m.rng() * team.level.react : 0; p.tkSlide = m.rng() < 0.08 * lvl; if (p.tkSlide && !p.tkGo) p.tkGo = 0.05; if (p.tkGo) p.jumpT = m.time + 0.9; // once he goes, he goes
  }
  if (!p.tkGo) return;
  const away = hyp(o.x - b.x, o.z - b.z), bx = b.x + b.vx * 0.17, bz = b.z + b.vz * 0.17, reach = hyp(bx - p.x, bz - p.z), mine = hyp(bx - p.x, bz - p.z) < hyp(o.x + o.vx * 0.17 - p.x, o.z + o.vz * 0.17 - p.z) + 0.15;
  if ((p.tkGo -= dt) > 0) return; p.tkGo = 1e-6;
  if (mine && reach < 1.5 && (away > 0.55 || m.rng() < dt * 2)) { p.tkGo = 0; m.tackle(p, false); } else if (p.tkSlide && reach > 1.5 && reach < 3.2 && hyp(o.vx, o.vz) > 4.8) { p.tkGo = 0; m.tackle(p, true); }
}

// ------------------------------------------------------------------ goalkeeper
function keeper(m, p, team, dt) {
  const b = m.ball, dir = team.dir, gx = -dir * HALF_L, own = m.owner;
  if (p.state === 'dive' || p.state === 'down') return;
  if (m.phase === 'restart' || m.phase === 'dead') {
    const h = homeSpot(m, p, m.poss);
    if (m.phase === 'restart' && ['penalty', 'corner'].includes(m.restart.type)) go(p, gx + dir * (m.restart.type === 'penalty' ? 0.2 : 1.5), 0); else go(p, h.x, h.z);
    p.wish.face = Math.atan2(b.z - p.z, b.x - p.x);
    return;
  }

  // a ball travelling at goal
  if (!own && b.vx * dir < -7) {
    let hit = null;
    for (let i = 1; i < m.path.length; i++) {
      const a = m.path[i - 1], c = m.path[i];
      if ((a.x - p.x) * dir > 0 && (c.x - p.x) * dir <= 0) {
        const f = (a.x - p.x) / (a.x - c.x || 1);
        hit = { t: lerp(a.t, c.t, f), z: lerp(a.z, c.z, f), y: lerp(a.y, c.y, f) }; break;
      }
    }
    if (hit && Math.abs(hit.z) < GOAL.halfW + 1.2 && hit.y < 3 && hit.t < 1.6) {
      if (!p.react || p.react.id !== m.kickId) p.react = { id: m.kickId, t: (0.29 + m.rng() * 0.13) / team.level.gk, err: m.rng.gauss() * 0.28 / team.level.gk };
      p.react.t -= dt;
      if (p.react.t > 0) { p.wish.mag = 0; p.wish.face = Math.atan2(b.vz * -1, b.vx * -1); return; }
      const dz = hit.z + p.react.err - p.z, need = Math.abs(dz) - 0.65;
      if (need > 0 && (need > hit.t * 3.6 || hit.t < 0.32)) {
        p.dive = { vx: 0, vz: Math.sign(dz) * clamp(Math.abs(dz) / Math.max(hit.t, 0.18), 1.5, 5.9 * team.level.gk), side: Math.sign(dz) * dir, high: clamp(hit.y / 2.2, 0, 1) };
        p.dir = dir > 0 ? 0 : Math.PI;
        m.setState(p, 'dive', 0.7);
      } else { go(p, p.x, hit.z, false, 0.05); p.wish.face = Math.atan2(b.z - p.z, b.x - p.x); }
      return;
    }
  }

  const user = m.users.find((u) => u.team === team.i);
  const inBox = m.inBox(b.x, b.z, team.i);
  if (user?.rush && own?.team !== team.i) { go(p, b.x, b.z, true, 0.1); return; }
  if (!own && inBox) { // claim loose balls
    const n = m.intercept(p);
    let first = true;
    for (const q of m.players) if (!q.off && q !== p && q.role !== 'GK' && m.intercept(q).t < n.t + (q.team === team.i ? 0.1 : -0.1)) { first = false; break; }
    if (first && m.inBox(n.x, n.z, team.i)) { go(p, n.x, n.z, true, 0.1); return; }
  }
  // stand on the line between ball and goal, further out as the ball gets closer
  const dist = hyp(b.x - gx, b.z);
  let out = clamp(dist * 0.13, 0.9, 5) + (dist > 45 ? 5 : 0);
  if (own && own.team !== team.i && dist < 20) {
    const free = !m.active(team.i).some((q) => q !== p && q.role !== 'GK' && hyp(q.x - gx, q.z) < dist && hyp(q.x - b.x, q.z - b.z) < 5);
    if (free) out = clamp(dist * 0.42, 2, 7.5);
  }
  const k = Math.min(1, out / (dist || 1));
  go(p, gx + (b.x - gx) * k, clamp(b.z * k, -3.4, 3.4), dist < 25, 0.15);
  if (dist < 32) p.wish.face = Math.atan2(b.z - p.z, b.x - p.x);
}

// ------------------------------------------------------------------ on the ball
export function thinkOwner(m, p, dt) {
  const team = m.teams[p.team], dir = team.dir, r = m.rng, gx = m.goalX(p.team);
  p.held = (p.held || 0) + dt; p.think -= dt;
  const hurry = team.level.react * 0.8; // closed down: make your mind up
  if (p.think > hurry && !p.hands && m.nearestOpp(p).d < 2.9) p.think = hurry;
  if (p.pending) return;
  const restart = m.phase === 'restart' ? m.restart.type : null;
  if (restart && p.think > 0) return;
  if (restart === 'penalty') return startKick(m, p, { type: 'shot', dx: dir, dz: 0, power: 0.3 + r() * 0.45, aim: (r() < 0.5 ? -1 : 1) * (0.5 + r() * 0.42) });
  if (p.hands && !restart && p.held < 1.3) { p.wish.face = dir > 0 ? 0 : Math.PI; return; }
  if (restart === 'corner') {
    const t = m.active(p.team).filter((q) => q !== p && hyp(gx - q.x, q.z) < 15);
    return startKick(m, p, { type: 'lob', dx: 0, dz: -Math.sign(p.z), power: 0.5, target: t[Math.floor(r() * t.length)] });
  }

  if (!p.hands && !restart) dribble(m, p, team, gx);
  if (p.think > 0) return;
  p.think = team.level.think * (0.7 + r() * 0.6);

  const dist = hyp(gx - p.x, p.z), press = m.nearestOpp(p);
  if (!p.hands && restart !== 'throwin' && restart !== 'goalkick' && dist < 32) {
    const a1 = Math.atan2(GOAL.halfW - p.z, Math.abs(gx - p.x)), a0 = Math.atan2(-GOAL.halfW - p.z, Math.abs(gx - p.x));
    const angle = a1 - a0, block = laneBlock(m, p.team, p.x, p.z, gx, 0);
    const v = angle * 1.5 - Math.min(block, 2.2) * 0.12 + (press.d < 1.5 ? 0.05 : 0);
    if (v > 0.36 + r() * 0.24 || (v > 0.2 && r() < 0.22)) {
      const fin = dist > 13 && r() < 0.35;
      return startKick(m, p, { type: fin ? 'finesse' : 'shot', dx: dir, dz: 0, power: clamp(0.4 + r() * 0.3 + dist * 0.006, 0, 0.88), aim: (r() < 0.72 ? -Math.sign(p.z || 1) : Math.sign(p.z || 1)) * (0.45 + r() * 0.48) });
    }
  }

  // weigh up every pass
  const line = m.offsideLine(p.team);
  let best = null, bs = -1e9;
  for (const q of m.active(p.team)) {
    if (q === p || q.x * dir > line + 0.2) continue;
    const x = q.x + q.vx * 0.5, z = q.z + q.vz * 0.5, d = hyp(x - p.x, z - p.z);
    if (d < 5 || d > (restart === 'throwin' ? 20 : 46)) continue;
    const open = Math.min(m.nearestOpp(q, x, z).d, 9), prog = (x - p.x) * dir;
    const block = laneBlock(m, p.team, p.x, p.z, x, z);
    const inBox = hyp(gx - x, z) < 17;
    const base = prog * 0.062 + open * 0.23 + (inBox ? 0.9 : 0) - (q.role === 'GK' ? 1.6 : 0) - (p.team === q.team && q.x * dir < -30 ? 0.6 : 0);
    let s = base - block * 1.6 - Math.abs(d - 13) * 0.03, type = 'pass';
    if (d > 17) { const l = base - 0.8 - d * 0.012 + (inBox && Math.abs(p.z) > 12 ? 0.7 : 0); if (l > s) { s = l; type = 'lob'; } }
    if (q.runT > 0 && prog > 4 && line < 40 && !p.hands && !restart) {
      const plan = pickThrough(m, p, q.x + dir * 9 - p.x, q.z - p.z, 0.5, q), ahead = plan ? headStart(m, p.team, plan) : -1;
      const th = base + 0.45 + Math.min(ahead, 1) * 0.8 - (plan ? laneBlock(m, p.team, p.x, p.z, plan.x, plan.z) * 1.6 : 9); if (ahead > 0 && th > s) { s = th; type = 'through'; }
    }
    s += r() * 0.35;
    if (s > bs) { bs = s; best = { q, type, d }; }
  }
  const adv = p.x * dir;
  const keep = restart || p.hands ? -5 : 2.15 - (press.d < 2.2 ? 1.0 : press.d < 4 ? 0.3 : 0) - clamp(p.held - 1.2, 0, 4) * 0.35 + (p.held < 0.5 ? 0.5 : 0) + (press.d > 6 ? 0.45 : 0) + (dist < 24 ? 0.25 : 0);
  if (best && bs > keep) {
    const dx = best.q.x - p.x, dz = best.q.z - p.z;
    return startKick(m, p, { type: best.type, dx: dx + (best.type === 'through' ? dir * 9 : 0), dz, power: best.type === 'through' ? 0.35 + r() * 0.35 : 0.3, target: best.q });
  }
  if ((adv < -34 && press.d < 2.5 && bs < 0) || p.hands || restart) startKick(m, p, { type: 'clear', dx: dir, dz: (r() - 0.5) * 0.7, power: 0.5 });
}

function dribble(m, p, team, gx) {
  const dir = team.dir, opps = m.teams[1 - p.team].players;
  let best = null, bs = -1e9;
  const wide = Math.abs(p.z) > 18, deep = p.x * dir > 38;
  const gz = wide && !deep ? p.z : 0;
  const ga = Math.atan2(gz - p.z, gx - p.x);
  // pick a way and run it for a moment; only somebody right on top of him makes him think again sooner
  if (p.wayT > m.time && p.way !== undefined && p.wayT < m.time + 1) best = { cx: Math.cos(p.way), cz: Math.sin(p.way) };
  else {
    for (let i = 0; i < 24; i++) {
      const a = (i / 24) * Math.PI * 2, cx = Math.cos(a), cz = Math.sin(a);
      const x = p.x + cx * 3.5, z = p.z + cz * 3.5;
      if (Math.abs(z) > HALF_W - 1 || Math.abs(x) > HALF_L - 1) continue;
      let s = Math.cos(a - ga) * 1.1 + Math.cos(a - p.dir) * 0.35;
      for (const o of opps) {
        if (o.off) continue;
        const d = hyp(o.x + o.vx * 0.3 - x, o.z + o.vz * 0.3 - z);
        if (d < 4.5) s -= (4.5 - d) * 0.42;
      }
      if (s > bs) { bs = s; best = { cx, cz, a }; }
    }
    p.way = best?.a; p.wayT = m.time + (m.nearestOpp(p).d < 2.2 ? 0.22 : 0.4) + m.rng() * 0.15;
  }
  if (!best) { p.wish.x = -Math.sign(p.x); p.wish.z = -Math.sign(p.z); p.wish.mag = 1; return; }
  p.wish.x = best.cx; p.wish.z = best.cz; p.wish.mag = 1;
  const o = m.nearestOpp(p);
  p.close = o.d < 1.9 && (o.p.x - p.x) * dir > 0 && m.teams[p.team].level.think < 0.6;
  if (o.d < 2.3 && (o.p.x - p.x) * dir > 0.3 && m.rng() < 0.012 / team.level.think * 0.4) m.doSkill(p, p.dir + (Math.sin(p.dir) * dir > 0 ? -1 : 1) * 1.3 * dir);
  p.wish.sprint = o.d > 3.5 || (best.cx * dir > 0.7 && (o.p.x - p.x) * dir < 0);
}
