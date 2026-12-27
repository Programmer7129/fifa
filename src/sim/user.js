import { HALF_L, clamp, hyp } from './constants.js';
import { startKick } from './kicks.js';
import { press } from './ai.js';

export const makeUser = (team) => ({ team, player: null, charge: null, support: false, rush: false, next: null });

export const emptyInput = () => ({ x: 0, z: 0, rx: 0, rz: 0, sprint: false, jockey: false, l1: false, r1: false, held: {}, pressed: {}, released: {} });

const ACTIONS = ['pass', 'shoot', 'lob', 'through'];
const FULL = 0.85; // seconds to fill the power bar

export function driveUsers(m, inputs, dt) {
  m.users.forEach((u, i) => drive(m, u, inputs[i] || emptyInput(), dt));
}

function drive(m, u, inp, dt) {
  u.support = false; u.rush = false;
  if (m.phase !== 'play' && m.phase !== 'restart') { u.charge = null; return; }
  const own = m.owner, mates = m.active(u.team).filter((p) => p.role !== 'GK' || p === own);
  if (!u.player || u.player.off || (u.player.role === 'GK' && own !== u.player)) u.player = bestDefender(m, u, mates);
  const attacking = own ? own.team === u.team : m.poss === u.team || (m.lastTouch?.team === u.team && !m.receiver);
  u.next = attacking ? null : bestDefender(m, u, mates.filter((p) => p !== u.player));

  const inPlay = m.phase === 'play';
  if (!attacking && inPlay) {
    if (inp.pressed.l1 && u.next) { u.player = u.next; u.charge = null; }
    if (inp.pressed.rs) { // right stick: switch towards a direction
      const l = hyp(inp.rx, inp.rz) || 1;
      let best = null, bs = 1e9;
      for (const p of mates) {
        if (p === u.player) continue;
        const dx = p.x - u.player.x, dz = p.z - u.player.z, d = hyp(dx, dz) || 1, c = (dx * inp.rx + dz * inp.rz) / (d * l);
        if (c > 0.5 && d * (2 - c) < bs) { bs = d * (2 - c); best = p; }
      }
      if (best) u.player = best;
    }
    // follow long balls and turnovers when the current man is out of the play
    const n = u.next;
    u.away = n && m.intercept(u.player).t > m.intercept(n).t + 1.6 ? (u.away || 0) + dt : 0;
    if (u.away > 0.35) { u.player = n; u.away = 0; }
  }

  const p = u.player, mag = Math.min(1, hyp(inp.x, inp.z)), w = p.wish;
  const free = p.state === 'run' || p.state === 'tackle';
  const aim = () => (mag > 0.2 ? [inp.x, inp.z] : [Math.cos(p.dir), Math.sin(p.dir)]);

  // movement
  if (mag > 0.12) Object.assign(w, { x: inp.x, z: inp.z, mag, sprint: inp.sprint, face: null });
  else if (own === p || m.receiver !== p) w.mag = 0;
  if (own === p && !inPlay && mag > 0.2) p.dir = Math.atan2(inp.z, inp.x);
  if (own === p && p.hands && inPlay) {
    p.held = (p.held || 0) + dt;
    // the keeper stays in the box with the ball, and can't sit on it for ever
    const nx = p.x + w.x * 0.3, nz = p.z + w.z * 0.3;
    if (!m.inBox(nx, nz, p.team)) w.mag = 0;
    if (p.held > 7) startKick(m, p, { type: 'clear', dx: m.teams[p.team].dir, dz: 0, power: 0.5 });
  }
  if (m.phase === 'restart' && own === p && m.phaseT > 12) startKick(m, p, { type: m.restart.type === 'penalty' ? 'shot' : 'pass', dx: Math.cos(p.dir), dz: Math.sin(p.dir), power: 0.4 });
  if (!own && m.receiver === p && !m.flagged.has(p)) { // help the receiver meet the pass
    const n = m.intercept(p), dx = n.x - p.x, dz = n.z - p.z, d = hyp(dx, dz);
    const against = mag > 0.5 && d > 0.5 && (dx * inp.x + dz * inp.z) / (d * mag) < -0.6;
    if (!against && d > 0.15) {
      const k = mag > 0.2 ? 0.3 : 0;
      Object.assign(w, { x: (dx / d) * (1 - k) + inp.x * k, z: (dz / d) * (1 - k) + inp.z * k, mag: clamp(d / 1.5, 0.3, 1), sprint: n.t > 0.4 && d > 3, face: null });
    }
  }
  p.shield = own === p && inp.jockey;
  if (p.shield) { w.sprint = false; w.mag = Math.min(w.mag, 0.6); }

  if (!attacking && inPlay) {
    u.charge = null;
    const b = m.ball;
    if (inp.jockey) w.face = Math.atan2(b.z - p.z, b.x - p.x);
    if (inp.held.pass && own) { const s = w.sprint; press(m, p, m.teams[u.team], dt, 0); w.sprint = w.sprint || s; if (mag > 0.3) { w.x += inp.x; w.z += inp.z; } }
    if (inp.pressed.shoot) m.tackle(p, false);
    if (inp.pressed.lob && free) m.tackle(p, true);
    u.support = inp.r1; u.rush = !!inp.held.through;
    return;
  }

  // on the ball, or waiting for it: press to charge, let go to kick
  if (inp.pressed.l1 && own === p && inPlay) sendRunner(m, p);
  for (const a of ACTIONS) if (inp.pressed[a]) u.charge = { a, t: 0 };
  if (!u.charge) return;
  const c = u.charge;
  c.t += dt;
  if (!inp.released[c.a] && inp.held[c.a] && c.t < FULL) return;
  u.charge = null;
  const [dx, dz] = aim(), power = clamp(c.t / FULL, 0.02, 1);
  let type = c.a === 'shoot' ? (inp.r1 ? 'finesse' : inp.l1 ? 'chip' : 'shot') : c.a;
  // with the ball stuck to a wing, a shot aimed away from goal is a clearance
  if (type === 'shot' && dx * m.teams[u.team].dir < -0.7) type = 'clear';
  const act = { type, dx, dz, power };
  if (own === p) startKick(m, p, act);
  else if (!own) p.queued = { ...act, t: 1.1 };
}

function sendRunner(m, p) {
  const dir = m.teams[p.team].dir;
  const c = m.active(p.team).filter((q) => q !== p && q.role !== 'GK' && q.runT <= 0)
    .sort((a, b) => hyp(a.x - p.x - dir * 8, a.z - p.z) - hyp(b.x - p.x - dir * 8, b.z - p.z))[0];
  if (c) { c.runT = 2.6; c.runZ = c.z; m.emit('run', { p: c }); }
}

function bestDefender(m, u, mates) {
  const b = m.ball, gx = -m.teams[u.team].dir * HALF_L;
  let best = null, bs = 1e9;
  for (const p of mates) {
    const n = m.intercept(p);
    const goalSide = hyp(p.x - gx, p.z) < hyp(b.x - gx, b.z) + 1;
    const s = n.t + (goalSide ? 0 : 0.7) + (p.state === 'down' ? 1 : 0);
    if (s < bs) { bs = s; best = p; }
  }
  return best;
}
