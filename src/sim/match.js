import { HALF_L, HALF_W, GOAL, BOX, SPOT, BALL_R, DT, DIFFICULTY, MATES, clamp, hyp, wrap, makeRng } from './constants.js';
import { makeBall, stepBall, setRoll } from './ball.js';
import { strideLength } from './gait.js';
import { TUNE } from './tune.js';
import { FORMATIONS, TEAMS } from './teams.js';
import { thinkTeams, thinkOwner, homeSpot } from './ai.js';
import { performKick, headBall } from './kicks.js';
import { driveUsers, makeUser } from './user.js';

const NUMBERS = [1, 3, 4, 5, 2, 8, 6, 10, 11, 9, 7];
const BUSY = new Set(['slide', 'down', 'dive', 'tackle', 'stumble']);
const TRAIL = 64;

export class Match {
  constructor({ teams = [TEAMS[0], TEAMS[1]], humans = [0], difficulty = 'hard', halfSeconds = 180, seed = 1, offside = true, practice = null } = {}) {
    this.rng = makeRng(seed);
    this.halfSeconds = halfSeconds;
    this.offsideOn = offside && !practice;
    this.practice = practice; // { opponents: 0..10 }: free play against that many outfielders and a keeper
    this.trail = Array.from({ length: TRAIL }, () => ({ id: -1, x: 0, z: 0, vx: 0, vz: 0 })); this.tick = 0;
    this.humans = humans;
    this.ball = makeBall();
    this.players = [];
    this.teams = teams.map((def, i) => this.makeTeam(def, i, humans.includes(i) ? MATES : DIFFICULTY[difficulty]));
    this.users = humans.map((t) => makeUser(t));
    this.events = [];
    this.half = 1; this.clock = 0; this.added = 0; this.time = 0;
    this.score = [0, 0];
    this.goals = [];
    this.stats = [0, 1].map(() => ({ shots: 0, onTarget: 0, passes: 0, completed: 0, tackles: 0, corners: 0, fouls: 0, saves: 0, poss: 0 }));
    this.owner = null; this.poss = 0; this.receiver = null; this.lastTouch = null; this.lastKicker = null;
    this.flagged = new Set(); this.kickId = 0; this.shot = null; this.path = [];
    this.firstKick = this.rng() < 0.5 ? 0 : 1;
    if (practice) this.practiceStart(0); else this.kickoff(this.firstKick);
  }

  makeTeam(def, i, level) {
    const team = { i, def, dir: i === 0 ? 1 : -1, level, players: [], line: 0 };
    FORMATIONS[def.formation].forEach(([pos, u, w], k) => {
      const r = this.rng, base = def.rating;
      const att = (bias) => clamp(base + bias + (r() - 0.5) * 0.12, 0.4, 0.98);
      const role = pos === 'GK' ? 'GK' : /B$/.test(pos) ? 'DF' : /M$/.test(pos) ? 'MF' : 'FW';
      const wide = Math.abs(w) > 0.5;
      const p = {
        id: this.players.length, team: i, k, pos, role, u, w, num: NUMBERS[k], name: def.names[k],
        pace: att(wide || role === 'FW' ? 0.07 : -0.03), pass: att(role === 'MF' ? 0.08 : 0), shot: att(role === 'FW' ? 0.09 : role === 'MF' ? 0 : -0.14),
        control: att(role === 'DF' ? -0.05 : 0.05), tackle: att(role === 'DF' ? 0.1 : role === 'FW' ? -0.16 : 0), air: att(pos === 'CB' || pos === 'ST' ? 0.1 : -0.05),
        str: att(pos === 'CB' || pos === 'ST' ? 0.08 : -0.03),
        x: 0, z: 0, px: 0, pz: 0, vx: 0, vz: 0, dir: 0, pdir: 0, stamina: 1,
        state: 'run', t: 0, cool: 0, tackleCool: 0, think: r() * 0.4, runT: 0, runCool: r() * 3,
        wish: { x: 0, z: 0, mag: 0, sprint: false, face: null },
        ax: 0, az: 0, phase: r(), pphase: 0, touchT: 9, touchGap: 0, touchDir: 0, touchA: 5, trap: 0, knock: 0, boost: 0,
        skill: null, skillCool: 0, close: false, jockey: false, shield: false, downFrom: null,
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
    if (this.practice) return HALF_L - 6;
    const dir = this.teams[t].dir;
    const xs = this.active(1 - t).map((o) => o.x * dir).sort((a, b) => b - a);
    return Math.max(0, xs[1] ?? 0, this.ball.x * dir);
  }

  // ---------------------------------------------------------------- main loop
  step(inputs = []) {
    const dt = DT, b = this.ball;
    this.time += dt; this.tick++;
    for (const p of this.players) { p.px = p.x; p.pz = p.z; p.pdir = p.dir; p.pphase = p.phase; }
    b.px = b.x; b.py = b.y; b.pz = b.z;

    if (this.phase === 'half' || this.phase === 'full') return;
    this.phaseT += dt;
    if (!this.practice && (this.phase === 'play' || this.phase === 'restart')) this.tickClock(dt);
    if (this.phase === 'half' || this.phase === 'full') return;

    if (this.phase === 'dead' && this.phaseT > this.deadFor) { if (this.practice) this.practiceStart(this.practiceX); else this.setup(); }
    if (this.phase === 'goal' && this.phaseT > (this.practice ? 2.2 : 6)) { if (this.practice) this.practiceStart(this.practiceX); else this.kickoff(1 - this.goalTeam); }

    // what defenders "see" is a moment old, so a sharp change of direction leaves them going the wrong way
    const o = this.owner, tr = this.trail[this.tick % TRAIL];
    tr.id = o ? o.id : -1; if (o) { tr.x = b.x; tr.z = b.z; tr.vx = o.vx; tr.vz = o.vz; }

    for (const p of this.players) { p.wish.mag = 0; p.wish.sprint = false; p.wish.face = null; p.close = false; p.jockey = false; p.shield = false; }
    if (this.phase !== 'goal') this.predict();
    thinkTeams(this, dt);
    driveUsers(this, inputs, dt);
    if (this.owner && !this.userOf(this.owner) && (this.phase === 'play' || this.phase === 'restart')) thinkOwner(this, this.owner, dt);
    if (this.phase === 'goal') this.celebrate();

    for (const p of this.players) if (!p.off) this.movePlayer(p, dt);
    this.separate(dt);
    this.moveBall(dt);
    if (this.phase === 'play') { this.contests(dt); this.checkBounds(); }
    if (this.practice && this.phase === 'play' && this.owner?.team === 1 && (this.lostT = (this.lostT || 0) + dt) > 1.6) this.practiceStart(this.practiceX);
    if (this.owner?.team === 0) this.lostT = 0;
  }

  /** The ball carrier as a defender with this much reaction delay perceives him. */
  seen(delay) {
    const t = this.trail[(this.tick - Math.min(TRAIL - 2, Math.round(delay / DT)) + TRAIL * 4) % TRAIL];
    return this.owner && t.id === this.owner.id ? t : null;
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
    if (p.icTick === this.tick) return p.ic; // same answer all tick
    p.icTick = this.tick;
    return (p.ic = this.findIntercept(p));
  }

  findIntercept(p) {
    const v = 5.6 + p.pace * 2.6;
    for (const n of this.path) {
      if (n.y > 1.9) continue;
      const d = hyp(n.x - p.x, n.z - p.z);
      if (d < 0.6 + v * Math.max(0, n.t - 0.12)) return n;
    }
    const e = this.path[39];
    return { x: e.x, z: e.z, y: e.y, t: 4 + hyp(e.x - p.x, e.z - p.z) / v };
  }

  /**
   * Where the intended receiver should meet the ball: low enough to control, before any opponent,
   * and otherwise with as little running as possible, so a pass to feet really is one.
   */
  meetPoint(p) {
    const v = 5.6 + p.pace * 2.6, foes = [];
    for (const o of this.teams[1 - p.team].players) if (!o.off && o.state === 'run' && hyp(o.x - p.x, o.z - p.z) < 22) foes.push(o);
    let best = null, bs = 1e9, first = null; const lead = this.leadTo; // a through ball: run on to it, don't come back for it
    for (const n of this.path) {
      if (n.y > 1.1 || Math.abs(n.x) > HALF_L || Math.abs(n.z) > HALF_W) continue;
      const d = hyp(n.x - p.x, n.z - p.z);
      if (d > 0.5 + v * n.t) continue;
      if (!first) first = n;
      let slack = 9;
      for (const o of foes) slack = Math.min(slack, (hyp(o.x - n.x, o.z - n.z) - 0.6) / 7.5 - n.t);
      if (slack < 0) { if (best) break; continue; } // someone else gets there from here on
      const s = lead ? hyp(n.x - lead.x, n.z - lead.z) - Math.min(slack, 0.6) * 2 : d + n.t * 2.2 - Math.min(slack, 0.6) * 2;
      if (s < bs) { bs = s; best = n; }
    }
    return best || first || this.intercept(p);
  }

  // ---------------------------------------------------------------- players
  setState(p, s, t) { p.state = s; p.t = t; p.dur = t; }

  topSpeed(p, w = p.wish) {
    const own = this.owner === p;
    let v = (5.4 + p.pace * 0.9) * TUNE.run;
    if (w.sprint) v = Math.max(v, (6.2 + p.pace * 3.2) * TUNE.sprint * (0.9 + 0.1 * p.stamina));
    if (own) v *= p.hands ? 0.6 : 0.95;
    if (own && p.close) v = 3.9;
    if (own && p.shield) v = 2.7;
    if (w.face !== null) v = Math.min(v, p.jockey && w.sprint ? 5.4 : 4.4);
    if (p.boost > 0) v = Math.max(v, 8.2) * 1.06;
    if (p.trap > 0) v *= 0.6;
    if (p.pending) v *= 0.85;
    return v * this.teams[p.team].level.pace;
  }

  movePlayer(p, dt) {
    const down = (k) => { p[k] = Math.max(0, p[k] - dt); };
    down('cool'); down('tackleCool'); down('skillCool'); down('trap'); down('boost'); down('knock');
    const own = this.owner === p, b = this.ball, fixed = this.phase === 'restart' && own;
    const bx = b.x - p.x, bz = b.z - p.z, bd = hyp(bx, bz);
    if (p.skill && (p.skill.t += dt) > p.skill.dur) p.skill = null;
    if (p.queued && (p.queued.t -= dt) <= 0) p.queued = null;
    if (p.t > 0) {
      p.t -= dt;
      if (p.state === 'slide' || p.state === 'tackle') this.tackleStep(p);
      if (p.t <= 0) {
        if (p.state === 'slide') { this.setState(p, 'down', 0.5); p.downFrom = 'slide'; }
        else if (p.state === 'dive') { this.setState(p, 'down', 0.6); p.downFrom = 'dive'; }
        else { p.state = 'run'; p.dive = null; p.downFrom = null; }
      }
    }
    if (p.pending) {
      const a = p.pending; a.wait -= dt; a.age += dt;
      if (!own) p.pending = null;
      else if (a.wait <= 0 && (p.hands || fixed || bd < 1.25 || a.age > 0.5)) { p.pending = null; performKick(this, p, a); }
    }
    if (p.kick) {
      p.kick.t += dt;
      if (p.pending) p.kick.t = Math.min(p.kick.t, p.kick.contact); // hold the swing until the ball is there
      if (p.kick.t > p.kick.contact + (p.kick.type === 'touch' || p.kick.type === 'trap' ? 0.2 : 0.45)) p.kick = null;
    }

    const w = p.wish, sp = hyp(p.vx, p.vz), ag = TUNE.agility;
    let tx = 0, tz = 0, up = 17, side = 27 * ag, brake = 24 * ag;
    if (p.state === 'slide') { const f = clamp(p.t / p.dur, 0, 1); tx = Math.cos(p.dir) * 9.5 * f; tz = Math.sin(p.dir) * 9.5 * f; up = side = brake = 60; }
    else if (p.state === 'dive') { const f = clamp(p.t / p.dur + 0.15, 0, 1); tx = p.dive.vx * f; tz = p.dive.vz * f; up = side = brake = 90; }
    else if (p.state === 'down') up = side = brake = 13;
    else if (p.state === 'stumble') { tx = p.vx * 0.4; tz = p.vz * 0.4; up = side = brake = 9; }
    else if (p.state === 'tackle' && p.t > p.dur - 0.18) { tx = Math.cos(p.dir) * 7; tz = Math.sin(p.dir) * 7; up = side = 45; }
    else if (!fixed && w.mag > 0.05) {
      const l = hyp(w.x, w.z) || 1, max = this.topSpeed(p) * Math.min(1, w.mag);
      let ux = w.x / l, uz = w.z / l;
      if (own && !p.hands && this.phase === 'play' && bd > 0.85) { // the ball is a stride ahead: run to it before turning
        const k = clamp((bd - 0.8) / 0.7, 0, 1); ux = ux * (1 - k) + (bx / bd) * k; uz = uz * (1 - k) + (bz / bd) * k;
        const n = hyp(ux, uz) || 1; ux /= n; uz /= n;
      }
      tx = ux * max; tz = uz * max;
      up = (19 + p.pace * 4) * (1 - 0.065 * sp) + (p.boost > 0 ? 14 : 0);
      side = (w.sprint ? 27 - sp : 30) * ag * (own && p.close ? 1.4 : 1);
    }
    p.stamina = clamp(p.stamina + (w.sprint && w.mag > 0.5 ? -0.01 : 0.005) * dt, 0.2, 1);

    // speed and direction change separately: legs drive forwards, plant to turn, dig in to stop
    const ovx = p.vx, ovz = p.vz, dx = tx - p.vx, dz = tz - p.vz;
    if (sp < 0.5) { const d = hyp(dx, dz), f = Math.min(1, (up * dt) / (d || 1)); p.vx += dx * f; p.vz += dz * f; } else {
      const ux = p.vx / sp, uz = p.vz / sp; let al = dx * ux + dz * uz, ac = -dx * uz + dz * ux;
      al = clamp(al, -brake * dt, up * dt); ac = clamp(ac, -side * dt, side * dt);
      p.vx += ux * al - uz * ac; p.vz += uz * al + ux * ac;
    }
    const ka = Math.min(1, dt * 12); p.ax += ((p.vx - ovx) / dt - p.ax) * ka; p.az += ((p.vz - ovz) / dt - p.az) * ka;
    p.x = clamp(p.x + p.vx * dt, -HALF_L - 3, HALF_L + 3); p.z = clamp(p.z + p.vz * dt, -HALF_W - 3, HALF_W + 3);
    const now = hyp(p.vx, p.vz);
    if (now > 0.2) p.phase = (p.phase + (now * dt) / (strideLength(now) * (own && p.close ? 0.72 : 1))) % 1;
    if (p.state === 'slide' || p.state === 'dive' || p.state === 'down') return;
    let want = null;
    if (w.face !== null) want = w.face;
    else if (!fixed && w.mag > 0.15 && now < 2.5) want = Math.atan2(w.z, w.x);
    else if (!fixed && now > 0.8) want = Math.atan2(p.vz, p.vx);
    else if (!fixed && !own) want = Math.atan2(bz, bx);
    if (want !== null) p.dir = wrap(p.dir + clamp(wrap(want - p.dir), -(17 - now * 0.6) * dt, (17 - now * 0.6) * dt));
  }

  separate() {
    const ps = this.players, out = (p) => p.off || p.state === 'slide' || p.state === 'down' || p.state === 'dive';
    for (let i = 0; i < ps.length; i++) {
      const a = ps[i]; if (out(a)) continue;
      for (let j = i + 1; j < ps.length; j++) {
        const c = ps[j], dx = c.x - a.x, dz = c.z - a.z;
        if (dx > 0.8 || dx < -0.8 || dz > 0.8 || dz < -0.8 || out(c)) continue;
        const d = hyp(dx, dz); if (d > 0.72 || d < 1e-6) continue;
        const nx = dx / d, nz = dz / d, wa = 0.5 + (c.str - a.str) * 0.8, m = 0.72 - d; // the stronger man gives less ground
        const ha = this.phase === 'restart' && this.owner === a, hc = this.phase === 'restart' && this.owner === c;
        if (!ha) { a.x -= nx * m * wa; a.z -= nz * m * wa; }
        if (!hc) { c.x += nx * m * (1 - wa); c.z += nz * m * (1 - wa); }
        const vn = (c.vx - a.vx) * nx + (c.vz - a.vz) * nz;
        if (vn < 0 && a.team !== c.team) { const J = vn * 0.55; a.vx += nx * J * wa; a.vz += nz * J * wa; c.vx -= nx * J * (1 - wa); c.vz -= nz * J * (1 - wa); }
      }
    }
  }

  // ---------------------------------------------------------------- ball
  moveBall(dt) {
    const b = this.ball, p = this.owner;
    if (!p) {
      stepBall(b, dt);
      if (b.hitFrame > 2) this.emit('post', { power: b.hitFrame });
      if (b.net && !b.net.told) { b.net.told = true; this.emit('net', { ...b.net }); }
      if (b.bounced > 2.5) this.emit('bounce', { power: b.bounced });
      b.hitFrame = 0; b.bounced = 0;
      return;
    }
    if (p.hands) {
      const ox = b.x, oy = b.y, oz = b.z, over = this.restart?.type === 'throwin' && this.phase === 'restart', f = over ? 0.1 : 0.38;
      b.x = p.x + Math.cos(p.dir) * f; b.z = p.z + Math.sin(p.dir) * f; b.y = over ? 2.02 : 1.12;
      b.vx = (b.x - ox) / dt; b.vy = (b.y - oy) / dt; b.vz = (b.z - oz) / dt; b.wx = b.wy = b.wz = 0;
    } else if (this.phase !== 'restart') this.dribble(p, dt);
    if (this.phase === 'restart') b.vx = b.vy = b.vz = b.wx = b.wy = b.wz = 0;
  }

  /**
   * Dribbling is a string of separate touches. Each one knocks the ball to where the foot will be a step or
   * three later; in between it runs free, and that gap is when a defender can nick it.
   */
  dribble(p, dt) {
    const b = this.ball, w = p.wish, dx = b.x - p.x, dz = b.z - p.z, dist = hyp(dx, dz);
    p.touchT += dt;
    if (dist > (p.knock > 0 ? 9 : 3.4)) { this.release(p); return; } // it has got away from him
    if (b.y > BALL_R || b.vy > 0) { b.vy -= 9.81 * dt; b.y += b.vy * dt; if (b.y <= BALL_R) { b.y = BALL_R; b.vy = 0; } }
    const want = w.mag > 0.15 ? Math.atan2(w.z, w.x) : null;
    let hold = null, r = 0.42;
    if (p.shield) { const o = this.nearestOpp(p); hold = o.d < 5 ? Math.atan2(p.z - o.p.z, p.x - o.p.x) : p.dir; r = 0.5; } else if (want === null || p.trap > 0) hold = p.dir;
    if (hold !== null && dist < 1.7) { // under the sole: settle it at his feet
      const k = p.trap > 0 ? 13 : 9, f = Math.min(1, dt * 24);
      const vx = p.vx + (p.x + Math.cos(hold) * r - b.x) * k, vz = p.vz + (p.z + Math.sin(hold) * r - b.z) * k;
      b.vx += (vx - b.vx) * f; b.vz += (vz - b.vz) * f; b.x += b.vx * dt; b.z += b.vz * dt; setRoll(b);
      p.touchT = 9; p.touchDir = p.dir; return;
    }
    const go = want ?? p.dir, turn = Math.abs(wrap(go - p.touchDir));
    if (dist < 1.05 && !p.skill && (p.touchT >= p.touchGap || (turn > 0.28 && p.touchT > 0.1))) this.touchBall(p, go);
    const s = hyp(b.vx, b.vz), a = p.pending && dist > 0.8 ? 16 : p.touchA, n = s > 0 ? Math.max(0, s - a * dt) / s : 0;
    b.vx *= n; b.vz *= n; b.x += b.vx * dt; b.z += b.vz * dt;
    if (dist < 2) { // small corrections as the run bends
      const nx = -Math.sin(go), nz = Math.cos(go), lat = (b.x - p.x) * nx + (b.z - p.z) * nz, c = lat * Math.min(1, dt * (p.close ? 7 : 3.5));
      if (Math.cos(go) * dx + Math.sin(go) * dz > 0) { b.x -= nx * c; b.z -= nz * c; }
    }
    setRoll(b);
  }

  /** One touch: play the ball so that it meets the player T seconds from now, going the way he wants. */
  touchBall(p, ang, { T = null, lead = null, decel = null } = {}) {
    const b = this.ball, w = p.wish, v = this.topSpeed(p) * Math.max(0.35, Math.min(1, w.mag)), sprint = w.sprint && !p.close;
    const step = strideLength(Math.max(v, 2)) / 2 / Math.max(v, 2) * (p.close ? 0.72 : 1);
    const auto = T === null;
    if (auto) T = clamp(step * (p.close ? 1 : sprint ? 3 : 2) * (sprint ? 0.6 + 0.4 * TUNE.touch : 1), 0.16, 1);
    if (lead === null) lead = p.close ? 0.4 : sprint ? 0.68 : 0.46;
    const cx = Math.cos(ang), cz = Math.sin(ang), vx = cx * v, vz = cz * v;
    const swing = hyp(vx - p.vx, vz - p.vz) / (25 * TUNE.agility); // how long he needs to get going that way
    if (auto && swing > 0.22) { T = clamp(swing, 0.22, 0.5); lead = 0.42; }
    let mx = 0, mz = 0, ux = p.vx, uz = p.vz; // walk his next T seconds forward
    for (let i = 0; i < 8; i++) { const ex = vx - ux, ez = vz - uz, d = hyp(ex, ez) || 1, k = Math.min(1, ((ex * ux + ez * uz > 0 ? 13 : 25 * TUNE.agility) * T) / 8 / d); ux += ex * k; uz += ez * k; mx += (ux * T) / 8; mz += (uz * T) / 8; }
    const a = decel ?? (p.close ? 3 : sprint ? 6.5 : 5) * TUNE.touch;
    const gx = p.x + mx + cx * lead - b.x, gz = p.z + mz + cz * lead - b.z, d = hyp(gx, gz) || 0.01;
    const s = Math.min(d / T + 0.5 * a * T, 17);
    b.vx = (gx / d) * s; b.vz = (gz / d) * s; b.y = BALL_R; b.vy = 0;
    p.touchT = 0; p.touchGap = T; p.touchDir = ang; p.touchA = a;
    if (!p.kick) p.kick = { type: 'touch', t: 0, contact: 0.05, foot: p.phase > 0.25 && p.phase < 0.75 ? 'L' : 'R' };
    this.emit('touch', { p, power: clamp(s / 20, 0.08, 0.6) });
  }

  /** Right-stick moves: knock it past him, cut across him, or drag it back. */
  doSkill(p, ang) {
    const b = this.ball;
    if (this.owner !== p || p.hands || p.pending || p.skillCool > 0 || p.state !== 'run' || this.phase !== 'play') return false;
    if (hyp(b.x - p.x, b.z - p.z) > 1.3) return false;
    const rel = wrap(ang - p.dir), a = Math.abs(rel), side = Math.sign(rel) || 1, sp = hyp(p.vx, p.vz);
    const type = a < 0.8 ? 'knock' : a < 2.3 ? 'cut' : 'dragback';
    p.skillCool = 0.4; p.trap = 0; p.kick = null; p.close = false;
    let out = ang;
    if (type === 'knock') {
      p.boost = 1; p.knock = 1.3; p.skill = { type, t: 0, dur: 0.25, side };
      p.wish.x = Math.cos(ang); p.wish.z = Math.sin(ang); p.wish.mag = 1; p.wish.sprint = true;
      this.touchBall(p, ang, { T: 0.95, lead: 0.6, decel: 8 });
    } else {
      out = type === 'cut' ? p.dir + side * Math.min(a, 1.35) : ang;
      const v = type === 'cut' ? Math.max(5.4, sp * 0.85) : 3.6, k = type === 'cut' ? 0.8 : 0.9;
      p.vx = p.vx * (1 - k) + Math.cos(out) * v * k; p.vz = p.vz * (1 - k) + Math.sin(out) * v * k;
      p.dir = wrap(p.dir + rel * 0.45); p.boost = 0.4; p.skill = { type, t: 0, dur: 0.28, side };
      p.wish.x = Math.cos(out); p.wish.z = Math.sin(out); p.wish.mag = 1;
      this.touchBall(p, out, { T: 0.36, lead: 0.5, decel: 5 });
    }
    // anyone diving in gets sent the wrong way
    for (const o of this.teams[1 - p.team].players) {
      if (o.off || o.role === 'GK' || o.state !== 'run') continue;
      const dx = p.x - o.x, dz = p.z - o.z, d = hyp(dx, dz); if (d > 2.9) continue;
      const closing = (o.vx * dx + o.vz * dz) / (d || 1), base = type === 'knock' ? 0.1 : 0.32;
      if (this.rng() < base + (p.control - o.tackle) * 0.9 + clamp(closing, 0, 5) * 0.08) { this.setState(o, 'stumble', 0.55); o.tackleCool = Math.max(o.tackleCool, 0.9); this.emit('beaten', { p: o }); }
    }
    this.emit('skill', { p, kind: type });
    return true;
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
    const b = this.ball, rel = hyp(b.vx - p.vx, b.vz - p.vz);
    this.arrive(p);
    this.flagged.clear();
    this.owner = p; this.poss = p.team; this.receiver = null; this.lastTouch = p; this.shot = null;
    p.hands = hands; p.think = 0.1 + this.teams[p.team].level.think * this.rng(); p.held = 0; p.skill = null;
    for (const u of this.users) if (u.team === p.team) u.player = p;
    if (p.queued) { const q = p.queued; p.queued = null; if (!hands) return performKick(this, p, q); }
    if (hands) return;
    // cushion it: the first touch kills most of the pace, then he goes where the stick says
    p.trap = 0.08 + clamp(rel / 30, 0, 0.6) * 0.22 + (b.y > 0.5 ? 0.1 : 0); p.touchT = 9; p.touchGap = 0; p.touchDir = p.dir;
    b.vx = p.vx + (b.vx - p.vx) * 0.18; b.vz = p.vz + (b.vz - p.vz) * 0.18; b.vy = Math.min(b.vy * 0.2, 0); b.wx = b.wy = b.wz = 0;
    if (rel > 5 && (!p.kick || p.kick.type === 'touch')) p.kick = { type: 'trap', t: 0.04, contact: 0.05, foot: 'R' };
    if (rel > 4) this.emit('touch', { p, power: clamp(rel / 40, 0.1, 0.5) });
  }

  release(p) { if (p && this.owner === p) { this.owner = null; p.hands = false; p.shield = false; p.pending = null; p.trap = 0; p.knock = 0; } }

  contests(dt) {
    const b = this.ball, own = this.owner;
    if (own) {
      if (own.hands) return;
      const mine = hyp(own.x - b.x, own.z - b.z);
      for (const o of this.teams[1 - own.team].players) {
        if (o.off || BUSY.has(o.state) || o.cool > 0) continue;
        const d = hyp(o.x - b.x, o.z - b.z);
        if (o.role === 'GK' && this.inBox(b.x, b.z, o.team) && d < 1.25 && d < mine + 0.5 && this.rng() < dt * 7) {
          this.release(own); own.cool = 0.6; this.stats[o.team].saves++; this.take(o, true); this.emit('save', { p: o }); return;
        }
        // the ball is nearer to him than to the man dribbling it
        const user = this.userOf(o), grab = user ? 5 : 4.5 * this.teams[o.team].level.tackle;
        if (d < 0.6 && d < mine - 0.08 && this.rng() < dt * grab * (own.shield ? 0.25 : own.close ? 0.6 : 1)) {
          this.release(own); own.cool = 0.5; this.stats[o.team].tackles++; this.take(o); return;
        }
      }
      return;
    }
    const speed = hyp(b.vx, b.vy, b.vz), kicker = this.lastKicker; let p = null, bs = 1e9;
    for (const q of this.players) {
      if (q.off || q.cool > 0 || q.state === 'slide' || q.state === 'down') continue;
      const d = hyp(q.x - b.x, q.z - b.z); if (d > 2) continue;
      if (q.role === 'GK' && this.inBox(b.x, b.z, q.team) && this.keeperTouch(q, speed)) return;
      if (q.state === 'dive' || q.state === 'stumble' || b.y > 2.45) continue;
      const foe = kicker && kicker.team !== q.team, user = this.userOf(q);
      if (this.receiver && q !== this.receiver && !foe && speed > 2) continue; // leave it, it's for him
      if (foe && speed > 9 && d < 0.34 && b.y < 1.85) return this.deflect(q, true); // hits him
      // a ball fizzed past an opponent is hard to reach; the man it was meant for gets every chance
      const reach = q === this.receiver ? 1.2 : foe ? clamp(0.81 - speed * 0.025, 0.34, 0.68) + (user ? 0.15 : 0) : user ? 1.05 : 0.85;
      if (d > reach) continue;
      if (b.y > 1.3 && !q.queued && (q === this.receiver || user) && this.nearestOpp(q).d > 1.4) continue; // let it drop
      const s = d - (q === this.receiver ? 0.35 : 0) - (b.y > 1.3 ? q.air * this.rng() * 1.5 : 0);
      if (s < bs) { bs = s; p = q; }
    }
    if (!p) return;
    if (b.y > 1.3) {
      if (b.y < 1.65 && speed < 14 && !p.queued && this.rng() < 0.6) return this.take(p);
      if (this.flagged.has(p)) return this.callOffside(p);
      this.arrive(p);
      return headBall(this, p);
    }
    const rel = hyp(b.vx - p.vx, b.vz - p.vz), friendly = kicker && kicker.team === p.team && !this.shot;
    if (friendly || rel < 13 + p.control * 6) {
      if (!friendly && rel > 9 && this.rng() < 0.4) return this.deflect(p);
      return this.take(p);
    }
    this.deflect(p);
  }

  /** The ball comes off a body or a stretched leg. */
  deflect(p, body = false) {
    const b = this.ball, r = this.rng;
    if (this.flagged.has(p)) return this.callOffside(p);
    let nx = b.x - p.x, nz = b.z - p.z; const d = hyp(nx, nz) || 1; nx /= d; nz /= d;
    const vn = (b.vx - p.vx) * nx + (b.vz - p.vz) * nz, k = body ? 1.35 : 1.2;
    if (vn < 0) { b.vx -= k * vn * nx; b.vz -= k * vn * nz; }
    const keep = body ? 0.6 : 0.45;
    b.vx = b.vx * keep + r.gauss() * 1.2; b.vz = b.vz * keep + r.gauss() * 1.6; b.vy = Math.abs(b.vy) * 0.3 + r() * 2.5; b.wx = b.wy = b.wz = 0;
    p.cool = 0.3; this.lastTouch = p; this.passLive = false; this.receiver = null;
    if (this.shot && this.shot.team !== p.team) this.emit('block', { p });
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
      if (diving) { this.setState(p, 'down', 0.55); p.downFrom = 'dive'; }
    } else {
      const side = Math.sign(b.z - p.z) || 1, dir = this.teams[p.team].dir;
      b.vx = dir * (-5 + this.rng() * 11); b.vz = side * (5 + this.rng() * 6); b.vy = 1 + this.rng() * 4; b.wx = b.wy = b.wz = 0;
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
        if (p.t > 0.24 || db > 0.95) return;
        p.done = true;
        // easier when the ball is away from his feet, harder in the middle of a trick
        const far = hyp(own.x - b.x, own.z - b.z);
        const chance = 0.55 + (p.tackle - own.control) * 0.8 + clamp(far - 0.6, 0, 1) * 0.5 - (behind ? 0.3 : 0) - (own.shield ? 0.25 : 0) - (own.close ? 0.12 : 0) - (own.skill ? 0.35 : 0);
        if (r() > chance) {
          if (behind && r() < 0.22) return this.foul(p, own, false);
          return;
        }
      }
      this.release(own); own.cool = 0.55; this.stats[p.team].tackles++;
      if (slide) { this.setState(own, 'down', 0.9); own.downFrom = 'fall'; }
      if (!slide && r() < 0.65) { this.emit('kick', { power: 0.3 }); return this.take(p); }
    } else {
      if (db > 0.9 || b.y > 0.8) return;
      p.done = true;
    }
    const a = p.dir + r.gauss() * 0.7, v = 6 + r() * 7;
    b.vx = Math.cos(a) * v; b.vz = Math.sin(a) * v; b.vy = 1; b.wx = b.wy = b.wz = 0;
    p.cool = slide ? 0.7 : 0.1; this.lastTouch = p; this.shot = null; this.receiver = null; this.passLive = false; this.flagged.clear();
    this.emit('kick', { power: 0.5 });
  }

  foul(p, victim, bad) {
    const pen = this.inBox(victim.x, victim.z, p.team);
    this.stats[p.team].fouls++;
    this.setState(victim, 'down', 1.4); victim.downFrom = 'fall';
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
    if (this.practice) wait = 0.9;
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
      this.clean(p);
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

  clean(p) {
    Object.assign(p, { state: 'run', t: 0, vx: 0, vz: 0, ax: 0, az: 0, cool: 0, tackleCool: 0, kick: null, dive: null, downFrom: null, hands: false, react: null, pending: null, queued: null, runT: 0, trap: 0, knock: 0, boost: 0, skill: null, touchT: 9 });
  }

  /** Training ground: straight back to it, ball at your feet. x is measured towards the goal you attack. */
  practiceStart(x = 0) {
    this.practiceX = x; this.phase = 'play'; this.phaseT = 0; this.restart = null; this.shot = null; this.receiver = null; this.owner = null; this.lostT = 0;
    this.passLive = false; this.flagged.clear(); this.poss = 0; this.lastKicker = this.lastTouch = null;
    const dir = this.teams[0].dir; Object.assign(this.ball, makeBall(), { x: x * dir }); this.ball.px = this.ball.x; this.ball.py = this.ball.y; this.ball.pz = 0;
    this.teams[1].players.forEach((p) => { p.off = p.role !== 'GK' && [4, 3, 6, 1, 7, 2, 5, 8, 9, 10].indexOf(p.k) >= this.practice.opponents; });
    for (const p of this.players) { this.clean(p); const s = homeSpot(this, p, 0); p.x = s.x; p.z = s.z; if (p.team && p.role !== 'GK') { const dx = p.x - this.ball.x, d = hyp(dx, p.z) || 1; if (d < 10) { p.x = this.ball.x + Math.max(dx * dir, 4) * dir * (10 / hyp(Math.max(dx * dir, 4), p.z)); p.z *= 10 / hyp(Math.max(dx * dir, 4), p.z); } } }
    const me = this.teams[0].players[9]; me.x = (x - 0.5) * dir; me.z = 0; me.dir = dir > 0 ? 0 : Math.PI;
    for (const p of this.players) { if (p !== me) p.dir = Math.atan2(-p.z, this.ball.x - p.x); p.px = p.x; p.pz = p.z; p.pdir = p.dir; }
    this.take(me); for (const u of this.users) u.charge = null;
    this.emit('cut');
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
  kicked(p, { receiver = null, shot = null, pass = false, lead = null }) {
    const wasRestart = this.phase === 'restart' ? this.restart.type : null;
    this.release(p);
    if (wasRestart) { this.phase = 'play'; this.phaseT = 0; }
    this.kickId++; this.kickTime = this.time; this.lastTouch = p; this.lastKicker = p; this.poss = p.team; p.cool = wasRestart ? 0.7 : 0.34; p.skill = null;
    this.ball.net = null;
    this.receiver = receiver; this.leadTo = lead; this.shot = shot; this.passLive = pass; this.ball.crossed = null;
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

