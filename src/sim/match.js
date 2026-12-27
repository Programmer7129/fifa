import { HALF_L, HALF_W, GOAL, BOX, SPOT, BALL_R, DT, DIFFICULTY, clamp, hyp, wrap, makeRng } from './constants.js';
import { makeBall, stepBall } from './ball.js';
import { FORMATIONS, TEAMS } from './teams.js';
import { thinkTeams, thinkOwner, homeSpot } from './ai.js';
import { performKick, headBall } from './kicks.js';
import { driveUsers, makeUser } from './user.js';

const NUMBERS = [1, 3, 4, 5, 2, 8, 6, 10, 11, 9, 7];
const BUSY = new Set(['slide', 'down', 'dive', 'tackle']);

export class Match {
  constructor({ teams = [TEAMS[0], TEAMS[1]], humans = [0], difficulty = 'normal', halfSeconds = 180, seed = 1, offside = true } = {}) {
    this.rng = makeRng(seed);
    this.halfSeconds = halfSeconds;
    this.offsideOn = offside;
    this.humans = humans;
    this.ball = makeBall();
    this.players = [];
    this.teams = teams.map((def, i) => this.makeTeam(def, i, humans.includes(i) ? 'normal' : difficulty));
    this.users = humans.map((t) => makeUser(t));
    this.events = [];
    this.half = 1; this.clock = 0; this.added = 0; this.time = 0;
    this.score = [0, 0];
    this.goals = [];
    this.stats = [0, 1].map(() => ({ shots: 0, onTarget: 0, passes: 0, completed: 0, tackles: 0, corners: 0, fouls: 0, saves: 0, poss: 0 }));
    this.owner = null; this.poss = 0; this.receiver = null; this.lastTouch = null; this.lastKicker = null;
    this.flagged = new Set(); this.kickId = 0; this.shot = null; this.path = [];
    this.firstKick = this.rng() < 0.5 ? 0 : 1;
    this.kickoff(this.firstKick);
  }

  makeTeam(def, i, level) {
    const team = { i, def, dir: i === 0 ? 1 : -1, level: DIFFICULTY[level], players: [], line: 0 };
    FORMATIONS[def.formation].forEach(([pos, u, w], k) => {
      const r = this.rng, base = def.rating;
      const att = (bias) => clamp(base + bias + (r() - 0.5) * 0.12, 0.4, 0.98);
      const role = pos === 'GK' ? 'GK' : /B$/.test(pos) ? 'DF' : /M$/.test(pos) ? 'MF' : 'FW';
      const wide = Math.abs(w) > 0.5;
      const p = {
        id: this.players.length, team: i, k, pos, role, u, w, num: NUMBERS[k], name: def.names[k],
        pace: att(wide || role === 'FW' ? 0.07 : -0.03), pass: att(role === 'MF' ? 0.08 : 0), shot: att(role === 'FW' ? 0.09 : role === 'MF' ? 0 : -0.14),
        control: att(role === 'DF' ? -0.05 : 0.05), tackle: att(role === 'DF' ? 0.1 : role === 'FW' ? -0.16 : 0), air: att(pos === 'CB' || pos === 'ST' ? 0.1 : -0.05),
        x: 0, z: 0, px: 0, pz: 0, vx: 0, vz: 0, dir: 0, pdir: 0, stamina: 1,
        state: 'run', t: 0, cool: 0, tackleCool: 0, think: r() * 0.4, runT: 0, runCool: r() * 3,
        wish: { x: 0, z: 0, mag: 0, sprint: false, face: null },
        pending: null, queued: null, hands: false, kick: null, yellow: 0, off: false, dive: null, react: null,
      };
      team.players.push(p); this.players.push(p);
    });
    return team;
  }

  emit(type, data = {}) { this.events.push({ type, ...data }); }
  drain() { const e = this.events; this.events = []; return e; }
  opp(t) { return this.teams[1 - t]; }
  active(t) { return this.teams[t].players.filter((p) => !p.off); }
  goalX(t) { return this.teams[t].dir * HALF_L; } // the goal team t attacks
  userOf(p) { return this.users.find((u) => u.player === p) || null; }
  inBox(x, z, defTeam) { return x * -this.teams[defTeam].dir > HALF_L - BOX.depth && Math.abs(x) <= HALF_L + 0.5 && Math.abs(z) < BOX.halfW; }
  nearestOpp(p, x = p.x, z = p.z) {
    let best = null, bd = 1e9;
    for (const o of this.teams[1 - p.team].players) { if (o.off) continue; const d = hyp(o.x - x, o.z - z); if (d < bd) { bd = d; best = o; } }
    return { p: best, d: bd };
  }
  /** x (in attacking terms for team t) of the last line an attacker may stand on. */
  offsideLine(t) {
    const dir = this.teams[t].dir;
    const xs = this.active(1 - t).map((o) => o.x * dir).sort((a, b) => b - a);
    return Math.max(0, xs[1] ?? 0, this.ball.x * dir);
  }

  // ---------------------------------------------------------------- main loop
  step(inputs = []) {
    const dt = DT, b = this.ball;
    this.time += dt;
    for (const p of this.players) { p.px = p.x; p.pz = p.z; p.pdir = p.dir; }
    b.px = b.x; b.py = b.y; b.pz = b.z;

    if (this.phase === 'half' || this.phase === 'full') return;
    this.phaseT += dt;
    if (this.phase === 'play' || this.phase === 'restart') this.tickClock(dt);
    if (this.phase === 'half' || this.phase === 'full') return;

    if (this.phase === 'dead' && this.phaseT > this.deadFor) this.setup();
    if (this.phase === 'goal' && this.phaseT > 6) this.kickoff(1 - this.goalTeam);

    for (const p of this.players) { p.wish.mag = 0; p.wish.sprint = false; p.wish.face = null; }
    if (this.phase !== 'goal') this.predict();
    thinkTeams(this, dt);
    driveUsers(this, inputs, dt);
    if (this.owner && !this.userOf(this.owner) && (this.phase === 'play' || this.phase === 'restart')) thinkOwner(this, this.owner, dt);
    if (this.phase === 'goal') this.celebrate();

    for (const p of this.players) if (!p.off) this.movePlayer(p, dt);
    this.separate();
    this.moveBall(dt);
    if (this.phase === 'play') { this.contests(dt); this.checkBounds(); }
  }

  tickClock(dt) {
    this.clock += (dt * 2700) / this.halfSeconds;
    if (this.owner && this.phase === 'play') this.stats[this.owner.team].poss += dt;
    const end = 2700 + this.added;
    if (this.clock < end) return;
    const danger = Math.abs(this.ball.x) > 28 && this.phase === 'play' && this.clock < end + 150;
    const pen = this.restart?.type === 'penalty' && this.phase === 'restart';
    if (danger || pen) return;
    this.phase = this.half === 1 ? 'half' : 'full';
    this.emit('whistle', { long: true });
    this.emit(this.phase === 'half' ? 'halftime' : 'fulltime');
  }

  startSecondHalf() {
    if (this.phase !== 'half') return;
    this.half = 2; this.clock = 0; this.added = 0;
    for (const t of this.teams) { t.dir *= -1; for (const p of t.players) p.stamina = Math.min(1, p.stamina + 0.35); }
    this.kickoff(1 - this.firstKick);
  }

  predict() {
    const b = { ...this.ball }, path = this.path;
    for (let i = 0; i < 40; i++) {
      const n = path[i] || (path[i] = {});
      n.t = i * 0.1; n.x = b.x; n.y = b.y; n.z = b.z;
      if (!this.owner) for (let k = 0; k < 4; k++) stepBall(b, 0.025, false);
    }
  }

  /** Earliest point on the ball's path this player can reach. */
  intercept(p) {
    if (p.icTick === this.time) return p.ic; // same answer all tick
    p.icTick = this.time;
    return (p.ic = this.findIntercept(p));
  }

  findIntercept(p) {
    const v = 5.2 + p.pace * 2.6;
    for (const n of this.path) {
      if (n.y > 1.9) continue;
      const d = hyp(n.x - p.x, n.z - p.z);
      if (d < 0.6 + v * Math.max(0, n.t - 0.12)) return n;
    }
    const e = this.path[39];
    return { x: e.x, z: e.z, y: e.y, t: 4 + hyp(e.x - p.x, e.z - p.z) / v };
  }

  // ---------------------------------------------------------------- players
  setState(p, s, t) { p.state = s; p.t = t; p.dur = t; }

  movePlayer(p, dt) {
    p.cool = Math.max(0, p.cool - dt); p.tackleCool = Math.max(0, p.tackleCool - dt);
    if (p.kick && (p.kick.t += dt) > 0.55) p.kick = null;
    if (p.queued && (p.queued.t -= dt) <= 0) p.queued = null;
    if (p.t > 0) {
      p.t -= dt;
      if (p.state === 'slide' || p.state === 'tackle') this.tackleStep(p);
      if (p.t <= 0) {
        if (p.state === 'slide') this.setState(p, 'down', 0.45);
        else if (p.state === 'dive') this.setState(p, 'down', 0.6);
        else { p.state = 'run'; p.dive = null; }
      }
    }
    if (p.pending && (p.pending.wait -= dt) <= 0) {
      const act = p.pending; p.pending = null;
      if (this.owner === p) performKick(this, p, act);
    }
    const fixed = this.phase === 'restart' && this.owner === p;
    let tx = 0, tz = 0, acc = 15;
    const w = p.wish;
    if (p.state === 'slide') { const f = clamp(p.t / p.dur, 0, 1); tx = Math.cos(p.dir) * 9 * f; tz = Math.sin(p.dir) * 9 * f; acc = 60; }
    else if (p.state === 'dive') { tx = p.dive.vx * clamp(p.t / p.dur + 0.15, 0, 1); tz = p.dive.vz * clamp(p.t / p.dur + 0.15, 0, 1); acc = 90; }
    else if (p.state === 'down') acc = 12;
    else if (!fixed && w.mag > 0.05) {
      const l = hyp(w.x, w.z) || 1;
      let max = 5.3 + p.pace * 0.7;
      if (w.sprint) max = (5.9 + p.pace * 2.9) * (0.88 + 0.12 * p.stamina);
      if (w.face !== null) max = 4.3;
      if (this.owner === p) max *= p.hands ? 0.6 : 0.9;
      if (p.state === 'tackle') max *= 0.7;
      max *= this.teams[p.team].level.pace;
      tx = (w.x / l) * max * Math.min(1, w.mag); tz = (w.z / l) * max * Math.min(1, w.mag);
      const sp = hyp(p.vx, p.vz);
      acc = 15 - sp * 0.55 + p.pace * 2;
    }
    p.stamina = clamp(p.stamina + (w.sprint && w.mag > 0.5 ? -0.011 : 0.004) * dt, 0.2, 1);
    const dvx = tx - p.vx, dvz = tz - p.vz, dv = hyp(dvx, dvz), lim = acc * dt;
    const f = dv > lim ? lim / dv : 1;
    p.vx += dvx * f; p.vz += dvz * f;
    p.x += p.vx * dt; p.z += p.vz * dt;
    p.x = clamp(p.x, -HALF_L - 3, HALF_L + 3); p.z = clamp(p.z, -HALF_W - 3, HALF_W + 3);
    if (p.state === 'slide' || p.state === 'dive' || p.state === 'down') return;
    let want = null;
    if (w.face !== null) want = w.face;
    else if (!fixed && hyp(p.vx, p.vz) > 0.7) want = w.mag > 0.2 ? Math.atan2(w.z, w.x) : Math.atan2(p.vz, p.vx);
    else if (!fixed) want = Math.atan2(this.ball.z - p.z, this.ball.x - p.x);
    if (want !== null) {
      const d = wrap(want - p.dir);
      p.dir = wrap(p.dir + clamp(d, -11 * dt, 11 * dt));
    }
  }

  separate() {
    const ps = this.players;
    for (let i = 0; i < ps.length; i++) for (let j = i + 1; j < ps.length; j++) {
      const a = ps[i], c = ps[j];
      if (a.off || c.off || a.state === 'slide' || c.state === 'slide' || a.state === 'down' || c.state === 'down') continue;
      const dx = c.x - a.x, dz = c.z - a.z, d = hyp(dx, dz);
      if (d > 0.74 || d < 1e-6) continue;
      const m = (0.74 - d) / 2, nx = dx / d, nz = dz / d;
      const heldA = this.phase === 'restart' && this.owner === a, heldC = this.phase === 'restart' && this.owner === c;
      if (!heldA) { a.x -= nx * m; a.z -= nz * m; }
      if (!heldC) { c.x += nx * m; c.z += nz * m; }
    }
  }

  // ---------------------------------------------------------------- ball
  moveBall(dt) {
    const b = this.ball, p = this.owner;
    if (!p) {
      stepBall(b, dt);
      if (b.hitFrame > 2) this.emit('post', { power: b.hitFrame });
      b.hitFrame = 0;
      return;
    }
    const ox = b.x, oy = b.y, oz = b.z;
    if (p.hands) {
      const over = this.restart?.type === 'throwin' && this.phase === 'restart';
      const f = over ? 0.1 : 0.38;
      b.x = p.x + Math.cos(p.dir) * f; b.z = p.z + Math.sin(p.dir) * f; b.y = over ? 2.02 : 1.12;
    } else if (this.phase !== 'restart') {
      const sp = hyp(p.vx, p.vz);
      p.touch = (p.touch || 0) + dt * (4 + sp * 0.9);
      let a = p.dir, reach = 0.42 + sp * 0.055 + Math.max(0, Math.sin(p.touch)) * sp * 0.045;
      if (p.shield) { const o = this.nearestOpp(p); if (o.d < 4) { a = Math.atan2(p.z - o.p.z, p.x - o.p.x); reach = 0.5; } }
      const k = 1 - Math.exp(-dt * 16);
      b.x += p.vx * dt + (p.x + Math.cos(a) * reach - b.x) * k;
      b.z += p.vz * dt + (p.z + Math.sin(a) * reach - b.z) * k;
      b.y = Math.max(BALL_R, b.y - 4 * dt);
    }
    b.vx = (b.x - ox) / dt; b.vy = (b.y - oy) / dt; b.vz = (b.z - oz) / dt;
    if (this.phase === 'restart') { b.vx = b.vy = b.vz = 0; }
  }

  /** The last pass reached a team-mate, by foot or head. */
  arrive(p) {
    const from = this.lastKicker;
    if (this.passLive && from && from !== p && from.team === p.team) this.stats[p.team].completed++;
    this.passLive = false;
  }

  /** Put the ball at a player's feet (or in a keeper's hands). */
  take(p, hands = false) {
    if (this.flagged.has(p) && this.phase === 'play') { this.flagged.clear(); this.callOffside(p); return; }
    this.arrive(p);
    this.flagged.clear();
    this.owner = p; this.poss = p.team; this.receiver = null; this.lastTouch = p; this.shot = null;
    p.hands = hands; p.think = 0.1 + this.teams[p.team].level.think * this.rng(); p.held = 0; p.shield = false;
    this.ball.spin = 0;
    for (const u of this.users) if (u.team === p.team) u.player = p;
    if (p.queued) { const q = p.queued; p.queued = null; if (!hands) performKick(this, p, q); }
  }

  release(p) { if (p && this.owner === p) { this.owner = null; p.hands = false; p.shield = false; p.pending = null; } }

  contests(dt) {
    const b = this.ball, own = this.owner;
    if (own) {
      if (own.hands) return;
      for (const o of this.teams[1 - own.team].players) {
        if (o.off || BUSY.has(o.state) || o.cool > 0) continue;
        const d = hyp(o.x - b.x, o.z - b.z), mine = hyp(own.x - b.x, own.z - b.z);
        if (o.role === 'GK' && this.inBox(b.x, b.z, o.team) && d < 1.25 && this.rng() < dt * 5) {
          this.release(own); own.cool = 0.6; this.stats[o.team].saves++; this.take(o, true); this.emit('save', { p: o }); return;
        }
        if (d < 0.5 && d < mine && this.rng() < dt * (own.shield ? 1 : 3.2)) { // ran onto a loose touch
          this.release(own); own.cool = 0.5; this.stats[o.team].tackles++; this.take(o); return;
        }
      }
      return;
    }
    const speed = hyp(b.vx, b.vy, b.vz);
    const near = [];
    for (const p of this.players) {
      if (p.off || p.cool > 0 || p.state === 'slide' || p.state === 'down') continue;
      const d = hyp(p.x - b.x, p.z - b.z);
      if (p.role === 'GK' && this.inBox(b.x, b.z, p.team) && this.keeperTouch(p, speed)) return;
      if (p.state === 'dive') continue;
      const foe = this.lastKicker && this.lastKicker.team !== p.team;
      // a ball fizzed past an opponent is hard to reach
      const reach = p === this.receiver ? 1.15 : foe ? clamp(0.95 - speed * 0.03, 0.4, 0.8) : this.userOf(p) ? 1.0 : 0.8;
      if (d < reach && b.y < 2.45) near.push({ p, s: d - (b.y > 1.2 ? p.air * this.rng() * 1.5 : 0) });
    }
    if (!near.length) return;
    near.sort((a, c) => a.s - c.s);
    const p = near[0].p;
    if (b.y > 1.25) {
      const gentle = b.y < 1.6 && speed < 13 && !p.queued;
      if (gentle && this.rng() < 0.6) return this.take(p);
      if (this.flagged.has(p)) return this.callOffside(p);
      this.arrive(p);
      return headBall(this, p);
    }
    const rel = hyp(b.vx - p.vx, b.vz - p.vz);
    const friendly = this.lastKicker && this.lastKicker.team === p.team && !this.shot;
    const limit = friendly ? 30 : 13 + p.control * 6;
    if (rel < limit) {
      if (this.lastKicker && this.lastKicker.team !== p.team && rel > 8 && this.rng() < 0.4) return this.deflect(p, 0.4);
      return this.take(p);
    }
    this.deflect(p, 0.45);
  }

  deflect(p, keep) {
    const b = this.ball, r = this.rng;
    if (this.flagged.has(p)) return this.callOffside(p);
    b.vx = b.vx * keep * (r() < 0.35 ? 1 : -0.5) + r.gauss() * 2; b.vz = b.vz * keep + r.gauss() * 3; b.vy = 1 + r() * 3.5; b.spin = 0;
    p.cool = 0.35; this.lastTouch = p; this.passLive = false; this.receiver = null;
    this.emit('kick', { power: 0.35 });
  }

  keeperTouch(p, speed) {
    const b = this.ball;
    const dx = Math.abs(b.x - p.x), dz = Math.abs(b.z - p.z);
    const diving = p.state === 'dive';
    const reach = diving ? 1.0 : 0.8;
    if (dx > 0.75 || dz > reach || b.y > (diving ? 2.4 : 2.55)) return false;
    if (this.lastKicker?.team === p.team && this.lastTouch?.team === p.team && b.y < 1.2) return false; // back-pass: feet only
    const shot = this.shot;
    const stretch = dz / reach, hard = clamp((speed - 13) / 16, 0, 1);
    this.lastTouch = p;
    // a stretching keeper facing a hard shot sometimes only gets fingertips to it
    if (shot && diving && this.rng() < 0.04 + 0.3 * stretch * hard / this.teams[p.team].level.gk) { p.cool = 0.5; b.vx *= 0.8; b.vz *= 0.9; return true; }
    if (shot) { this.stats[p.team].saves++; if (!shot.counted) { shot.counted = true; this.stats[shot.team].onTarget++; } this.emit('save', { p }); }
    if (this.rng() < 0.95 - hard * 0.75 - stretch * 0.25) {
      this.take(p, true);
      if (diving) this.setState(p, 'down', 0.55);
    } else {
      const side = Math.sign(b.z - p.z) || 1, dir = this.teams[p.team].dir;
      b.vx = dir * (-5 + this.rng() * 11); b.vz = side * (5 + this.rng() * 6); b.vy = 1 + this.rng() * 4; b.spin = 0;
      p.cool = 0.5; this.shot = null; this.receiver = null; this.passLive = false; this.flagged.clear();
    }
    return true;
  }

  // ---------------------------------------------------------------- tackling
  tackle(p, slide) {
    if (BUSY.has(p.state) || p.tackleCool > 0 || this.phase !== 'play') return;
    const b = this.ball;
    if (hyp(b.x - p.x, b.z - p.z) < 5) p.dir = Math.atan2(b.z + b.vz * 0.1 - p.z, b.x + b.vx * 0.1 - p.x);
    this.setState(p, slide ? 'slide' : 'tackle', slide ? 0.7 : 0.32);
    p.done = false; p.tackleCool = slide ? 1.6 : 0.75;
    this.emit(slide ? 'slide' : 'swipe', { p });
  }

  tackleStep(p) {
    if (p.done || this.phase !== 'play') return;
    const b = this.ball, own = this.owner, slide = p.state === 'slide', r = this.rng;
    if (own && (own.team === p.team || own.hands)) return;
    const fx = p.x + Math.cos(p.dir) * 0.6, fz = p.z + Math.sin(p.dir) * 0.6;
    const db = hyp(b.x - fx, b.z - fz);
    if (own) {
      const behind = Math.cos(wrap(p.dir - own.dir)) > 0.55 && hyp(own.x - p.x, own.z - p.z) < hyp(b.x - p.x, b.z - p.z);
      if (slide) {
        const dm = hyp(own.x - fx, own.z - fz);
        if (dm < 0.6 && (behind || db > 0.95)) { p.done = true; return this.foul(p, own, behind); }
        if (db > 0.85) return;
        p.done = true;
      } else {
        if (p.t > 0.2 || db > 0.95) return;
        p.done = true;
        const chance = 0.6 + (p.tackle - own.control) * 0.8 - (behind ? 0.3 : 0) - (own.shield ? 0.25 : 0);
        if (r() > chance) {
          if (behind && r() < 0.22) return this.foul(p, own, false);
          return;
        }
      }
      this.release(own); own.cool = 0.55; this.stats[p.team].tackles++;
      if (slide) this.setState(own, 'down', 0.5);
      if (!slide && r() < 0.65) { this.emit('kick', { power: 0.3 }); return this.take(p); }
    } else {
      if (db > 0.9 || b.y > 0.8) return;
      p.done = true;
    }
    const a = p.dir + r.gauss() * 0.7, v = 6 + r() * 7;
    b.vx = Math.cos(a) * v; b.vz = Math.sin(a) * v; b.vy = 1; b.spin = 0;
    p.cool = slide ? 0.7 : 0.1; this.lastTouch = p; this.shot = null; this.receiver = null; this.passLive = false; this.flagged.clear();
    this.emit('kick', { power: 0.5 });
  }

  foul(p, victim, bad) {
    const pen = this.inBox(victim.x, victim.z, p.team);
    this.stats[p.team].fouls++;
    this.setState(victim, 'down', 1.4);
    this.added += 25;
    let card = null;
    if (bad ? this.rng() < 0.6 : this.rng() < 0.15) { p.yellow++; card = p.yellow > 1 ? 'red' : 'yellow'; }
    this.emit('foul', { p, victim, card, pen });
    if (card === 'red') this.sendOff = p;
    if (pen) this.stop('penalty', victim.team, this.goalX(victim.team) - this.teams[victim.team].dir * SPOT, 0, 2.2);
    else this.stop('freekick', victim.team, clamp(victim.x, -HALF_L + 1, HALF_L - 1), clamp(victim.z, -HALF_W + 1, HALF_W - 1), 1.8);
  }

  callOffside(p) {
    this.flagged.clear();
    this.emit('offside', { p });
    this.stop('freekick', 1 - p.team, p.x, p.z, 1.4);
  }

  // ---------------------------------------------------------------- restarts
  checkBounds() {
    const b = this.ball;
    if (b.crossed?.goal) return this.goal(b.crossed.side);
    if (Math.abs(b.x) > HALF_L + BALL_R) {
      const side = Math.sign(b.x), attack = this.teams[0].dir === side ? 0 : 1;
      if (this.shot && !this.shot.counted && Math.abs(b.z) < 9) this.emit('miss', { team: attack });
      if (this.lastTouch?.team === attack) return this.stop('goalkick', 1 - attack, side * (HALF_L - 5.5), b.z > 0 ? 5 : -5, 1.2);
      this.stats[attack].corners++;
      return this.stop('corner', attack, side * (HALF_L - 0.4), Math.sign(b.z || 1) * (HALF_W - 0.4), 1.2);
    }
    if (Math.abs(b.z) > HALF_W + BALL_R) this.stop('throwin', 1 - (this.lastTouch?.team ?? 0), clamp(b.x, -HALF_L + 1, HALF_L - 1), Math.sign(b.z) * (HALF_W + 0.15), 0.9);
  }

  goal(side) {
    const t = this.teams[0].dir === side ? 0 : 1;
    this.score[t]++;
    let scorer = this.shot && this.shot.team === t ? this.shot.p : this.lastTouch;
    const own = scorer.team !== t;
    if (this.shot && !this.shot.counted && this.shot.team === t) { this.shot.counted = true; this.stats[t].onTarget++; }
    const minute = Math.min(this.half * 45, (this.half - 1) * 45 + Math.floor(this.clock / 60) + 1);
    this.goals.push({ team: t, name: scorer.name, own, minute });
    this.goalTeam = t; this.scorer = own ? this.active(t)[9] || this.active(t)[1] : scorer;
    this.release(this.owner); this.shot = null; this.receiver = null; this.added += 40;
    this.phase = 'goal'; this.phaseT = 0;
    this.emit('goal', { team: t, scorer, own, minute });
  }

  celebrate() {
    const s = this.scorer, dir = this.teams[this.goalTeam].dir;
    const cx = dir * (HALF_L - 6), cz = (Math.sign(s.z) || 1) * (HALF_W - 5);
    for (const p of this.active(this.goalTeam)) {
      if (p.role === 'GK') continue;
      const tx = p === s ? cx : s.x - Math.cos(p.k) * 1.8, tz = p === s ? cz : s.z - Math.sin(p.k) * 1.8;
      const d = hyp(tx - p.x, tz - p.z);
      if (d > 1.2 && (p === s || p.role !== 'DF')) Object.assign(p.wish, { x: tx - p.x, z: tz - p.z, mag: 1, sprint: true });
    }
  }

  stop(type, team, x, z, wait) {
    this.emit('whistle', { long: false, soft: type === 'throwin' || type === 'corner' || type === 'goalkick' });
    this.restart = { type, team, x, z };
    if (this.owner) this.release(this.owner);
    this.shot = null; this.receiver = null; this.passLive = false; this.flagged.clear();
    this.phase = 'dead'; this.phaseT = 0; this.deadFor = wait;
    for (const p of this.players) { p.pending = null; p.queued = null; }
    this.emit('restart', { kind: type, team });
  }

  kickoff(team) {
    this.restart = { type: 'kickoff', team, x: 0, z: 0 };
    this.setup();
    this.emit('restart', { kind: 'kickoff', team });
  }

  /** Cut to the restart: everyone in position, taker over the ball. */
  setup() {
    const r = this.restart, b = this.ball, att = this.teams[r.team], dir = att.dir;
    if (this.sendOff) { this.sendOff.off = true; this.sendOff = null; }
    Object.assign(b, makeBall(), { x: r.x, z: r.z });
    b.px = b.x; b.py = b.y; b.pz = b.z;
    this.poss = r.team;
    const outfield = this.active(r.team).filter((p) => p.role !== 'GK');
    const byDist = (arr) => arr.slice().sort((a, c) => hyp(a.x - r.x, a.z - r.z) - hyp(c.x - r.x, c.z - r.z));
    let taker;
    if (r.type === 'goalkick') taker = this.active(r.team).find((p) => p.role === 'GK') || outfield[0];
    else if (r.type === 'penalty' || r.type === 'kickoff') taker = outfield.slice().sort((a, c) => c.shot - a.shot)[0];
    else if (r.type === 'corner') taker = outfield.slice().sort((a, c) => c.pass - a.pass)[0];
    else taker = byDist(outfield.filter((p) => r.type !== 'throwin' || p.role !== 'FW'))[0] || outfield[0];
    r.taker = taker;

    for (const p of this.players) {
      if (p.off) continue;
      p.state = 'run'; p.t = 0; p.vx = p.vz = 0; p.cool = 0; p.kick = null; p.dive = null; p.hands = false; p.react = null; p.pending = null; p.queued = null; p.runT = 0;
      const s = homeSpot(this, p, r.team);
      p.x = s.x; p.z = s.z;
      this.keepLegal(p);
    }
    if (r.type === 'corner') this.arrangeCorner(taker);
    const face = r.type === 'corner' ? Math.atan2(-r.z, r.x - dir * 9 - r.x) : r.type === 'throwin' ? Math.atan2(-r.z, dir * 12) : Math.atan2(r.type === 'kickoff' ? 0.4 : -r.z * (r.type === 'freekick' ? 0.8 : 0), this.goalX(r.team) - r.x);
    const back = r.type === 'throwin' ? 0 : 0.5;
    taker.x = r.x - Math.cos(face) * back; taker.z = r.z - Math.sin(face) * back; taker.dir = face;
    for (const p of this.players) {
      if (p !== taker) p.dir = Math.atan2(b.z - p.z, b.x - p.x);
      p.px = p.x; p.pz = p.z; p.pdir = p.dir;
    }
    this.owner = taker; taker.hands = r.type === 'throwin'; taker.held = 0; taker.think = 1.1 + this.rng() * 0.6;
    this.phase = 'restart'; this.phaseT = 0; this.lastTouch = taker; this.lastKicker = null;
    for (const u of this.users) { u.charge = null; u.player = u.team === r.team ? taker : byDist(this.active(u.team).filter((p) => p.role !== 'GK'))[0]; }
    this.emit('cut');
    if (r.type === 'kickoff' || r.type === 'penalty') this.emit('whistle', { long: false });
  }

  arrangeCorner(taker) {
    const r = this.restart, dir = this.teams[r.team].dir, gx = dir * HALF_L, side = Math.sign(r.z);
    const spots = [[6, 0], [8, -4], [9, 4], [12, 1], [11, -7], [18, 3], [20, -9], [30, 8], [32, -8]];
    const atts = this.active(r.team).filter((p) => p !== taker && p.role !== 'GK').sort((a, c) => c.air - a.air);
    const defs = this.active(1 - r.team).filter((p) => p.role !== 'GK').sort((a, c) => c.air - a.air);
    atts.forEach((p, i) => { p.x = gx - dir * spots[i][0]; p.z = spots[i][1] * side; });
    defs.forEach((p, i) => {
      if (i < 7) { p.x = gx - dir * Math.max(2, spots[i][0] - 1.1); p.z = spots[i][1] * side * 0.85 + 0.5 * side; } else if (i === 7) { p.x = gx - dir * 3; p.z = side * 3.4; } else { p.x = gx - dir * 34; p.z = (i - 8.5) * 16; }
    });
  }

  /** Clamp a player to where the laws allow while the ball is dead. */
  keepLegal(p) {
    const r = this.restart;
    if (!r || p === r.taker && this.phase === 'restart') return;
    const own = this.teams[p.team].dir;
    if (r.type === 'kickoff') { // own half; opponents outside the circle, team-mates off the spot
      const room = p.team === r.team ? 5 : 9.3;
      p.x = Math.min(p.x * own, -0.4, Math.abs(p.z) < room ? -Math.sqrt(room * room - p.z * p.z) : -0.4) * own;
      return;
    }
    if (r.type === 'penalty') {
      const side = this.teams[r.team].dir;
      if (p.role === 'GK' && p.team !== r.team) { p.x = side * (HALF_L - 0.2); p.z = clamp(p.z, -1, 1); return; }
      p.x = Math.min(p.x * side, HALF_L - BOX.depth - 1 - ((p.k * 7) % 4)) * side;
    }
    if (p.team !== r.team || r.type === 'penalty') {
      const min = r.type === 'throwin' ? 2.2 : r.type === 'corner' ? 9.15 : r.type === 'goalkick' ? 14 : 9.15;
      const dx = p.x - r.x, dz = p.z - r.z, d = hyp(dx, dz) || 0.01;
      if (d < min) { p.x = r.x + (dx / d) * min; p.z = r.z + (dz / d) * min; }
    }
  }

  // Called by kicks.js once the ball leaves a foot, head or hand.
  kicked(p, { receiver = null, shot = null, pass = false }) {
    const wasRestart = this.phase === 'restart' ? this.restart.type : null;
    this.release(p);
    if (wasRestart) { this.phase = 'play'; this.phaseT = 0; }
    this.kickId++; this.lastTouch = p; this.lastKicker = p; this.poss = p.team; p.cool = wasRestart ? 0.7 : 0.38;
    this.receiver = receiver; this.shot = shot; this.passLive = pass; this.ball.crossed = null;
    if (pass) this.stats[p.team].passes++;
    if (shot) this.stats[p.team].shots++;
    this.flagged.clear();
    if (this.offsideOn && !['throwin', 'corner', 'goalkick'].includes(wasRestart)) {
      const dir = this.teams[p.team].dir, line = this.offsideLine(p.team) + 0.25;
      for (const m of this.active(p.team)) if (m !== p && m.x * dir > line) this.flagged.add(m);
    }
    for (const u of this.users) if (u.team === p.team && receiver) u.player = receiver;
  }
}

export { GOAL };
