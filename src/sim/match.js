import { HALF_L, HALF_W, GOAL, BOX, SPOT, BALL_R, DT, DIFFICULTY, MATES, clamp, hyp, wrap, makeRng } from './constants.js';
import { makeBall, stepBall, setRoll, rollReach, NUDGE } from './ball.js';
import { strideLength } from './gait.js';
import { TUNE } from './tune.js';
import { FORMATIONS, TEAMS } from './teams.js';
import { thinkTeams, thinkOwner, homeSpot } from './ai.js';
import { performKick, headBall } from './kicks.js';
import { driveUsers, makeUser } from './user.js';

const NUMBERS = [1, 3, 4, 5, 2, 8, 6, 10, 11, 9, 7];
const BUSY = new Set(['slide', 'down', 'dive', 'tackle', 'stumble']);
const TRAIL = 64;
const SLIDE = 0.7, slideRate = (e) => clamp(1.25 - e / SLIDE, 0, 1); // full pace, then the grass takes it
const TACKLE = { dur: 0.5, at: 0.17 }; // the boot goes through the ball at .20 s of a .55 s clip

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
        ax: 0, az: 0, phase: r(), pphase: 0, touchT: 9, touchDir: 0, trap: 0, stick: null, prep: false, heavy: 0, guard: 0, lunge: 0, tk: null, tkAt: -1, tkGo: 0, jumpT: 0, touches: 0, knock: 0, boost: 0,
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

    for (const p of this.players) { p.wish.mag = 0; p.wish.sprint = false; p.wish.face = null; p.stick = null; p.prep = false; p.close = false; p.jockey = false; p.shield = false; }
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
      if (slack < (lead ? -0.7 : 0)) { if (best) break; continue; } // someone else gets there from here on; for a ball into space he backs himself
      const s = lead ? hyp(n.x - lead.x, n.z - lead.z) : d + n.t * 2.2 - Math.min(slack, 0.6) * 2;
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
    if (p.trap > 0) v *= 0.7;
    if (p.heavy > 0) v *= 0.55;
    return v * this.teams[p.team].level.pace;
  }

  movePlayer(p, dt) {
    const down = (k) => { p[k] = Math.max(0, p[k] - dt); };
    down('cool'); down('tackleCool'); down('skillCool'); down('trap'); down('boost'); down('knock'); down('heavy'); down('guard'); down('lunge');
    const own = this.owner === p, b = this.ball, fixed = this.phase === 'restart' && own, live = !p.hands && this.phase === 'play';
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
      else if (a.wait <= 0 && (p.hands || fixed || bd < 1.2 || a.age > 0.6)) { p.pending = null; performKick(this, p, a); }
    }
    if (p.kick) {
      p.kick.t += dt;
      if (p.pending) p.kick.t = Math.min(p.kick.t, p.kick.contact); // hold the swing until the ball is there
      if (p.kick.t > p.kick.contact + (p.kick.type === 'touch' || p.kick.type === 'trap' ? 0.2 : 0.45)) p.kick = null;
    }

    const w = p.wish, sp = hyp(p.vx, p.vz), ag = TUNE.agility;
    let tx = 0, tz = 0, up = 17, side = 27 * ag, brake = 24 * ag;
    if (p.state === 'slide') { const v = (p.tk?.v || 8) * slideRate(p.dur - p.t); tx = Math.cos(p.dir) * v; tz = Math.sin(p.dir) * v; up = side = brake = 60; }
    else if (p.state === 'dive') { const f = clamp(p.t / p.dur + 0.15, 0, 1); tx = p.dive.vx * f; tz = p.dive.vz * f; up = side = brake = 90; }
    else if (p.state === 'down') up = side = brake = 13;
    else if (p.state === 'stumble') { tx = p.vx * 0.4; tz = p.vz * 0.4; up = side = brake = 9; }
    else if (p.state === 'tackle') { const e = p.dur - p.t; if (e < 0.2) { tx = p.tk.vx; tz = p.tk.vz; up = side = brake = 48; } else { tx = p.vx * 0.55; tz = p.vz * 0.55; up = side = brake = 14; } } // step in, then get the feet back under him
    else if (own && p.shield && !p.hands && !fixed) { // stand between the ball and whoever wants it
      const o = this.nearestOpp(p), ex = o.p ? o.p.x - b.x : -Math.cos(p.dir), ez = o.p ? o.p.z - b.z : -Math.sin(p.dir), l = hyp(ex, ez) || 1;
      const gx = b.x + (ex / l) * 0.5 - p.x, gz = b.z + (ez / l) * 0.5 - p.z, g = hyp(gx, gz) || 1, v = Math.min(3.2, g * 7);
      tx = (gx / g) * v; tz = (gz / g) * v; w.face = Math.atan2(-ez, -ex);
    } else if (!fixed && (w.mag > 0.05 || (own && live && bd > 0.8))) {
      const still = w.mag <= 0.05, l = still ? bd : hyp(w.x, w.z) || 1, max = still ? Math.min(this.topSpeed(p, { ...w, sprint: true }), hyp(b.vx, b.vz) + (bd - 0.4) * 3) : this.topSpeed(p) * Math.min(1, w.mag);
      let ux = (still ? bx : w.x) / l, uz = (still ? bz : w.z) / l;
      if (own && live && !still) { // the ball is a stride or more ahead: get to it before turning
        const k = clamp((bd - 0.55) / 0.55, 0, 1); ux = ux * (1 - k) + (bx / bd) * k; uz = uz * (1 - k) + (bz / bd) * k;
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
    if (p.state === 'slide' || p.state === 'dive' || p.state === 'down' || p.state === 'tackle') return;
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
        const nx = dx / d, nz = dz / d, mate = a.team === c.team, wa = mate && this.owner === a ? 0 : mate && this.owner === c ? 1 : 0.5 + (c.str - a.str) * 0.8, m = 0.72 - d; // the stronger man gives less ground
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
   * On the ball. Nothing holds the ball to him: it rolls free under the same physics as any other ball, and he can
   * only change what it does when a foot reaches it. Between touches a defender can get there first.
   */
  dribble(p, dt) {
    const b = this.ball, w = p.wish, live = p.pending ? 9 : 0;
    p.touchT += dt;
    stepBall(b, dt);
    if (p.touchT <= NUDGE.for && b.y < 0.2) { const s = hyp(b.vx, b.vz), k = s > 0 ? Math.max(0, 1 - (NUDGE.drag * dt) / s) : 0; b.vx *= k; b.vz *= k; }
    if (live && b.y < 0.2) { const s = hyp(b.vx, b.vz), dx = b.x - p.x, dz = b.z - p.z; if (s > 0 && hyp(dx, dz) > 0.9) { const k = Math.max(0, 1 - (live * dt) / s); b.vx *= k; b.vz *= k; } } // about to strike it: he took a little off the last touch
    const dx = b.x - p.x, dz = b.z - p.z, dist = hyp(dx, dz), v = hyp(p.vx, p.vz), bs = hyp(b.vx, b.vz);
    if (dist > (p.knock > 0 ? 9 : 3.6)) { this.release(p); return; } // it has got away from him
    if (b.y > 0.5 || p.skill) return;
    const want = w.mag > 0.15 ? Math.atan2(w.z, w.x) : null, sprint = w.sprint && !p.close;

    if (want === null || p.trap > 0) { // no direction: bring it to rest beside him
      if (dist > 0.9 || p.touchT < 0.12 || bs < 0.35) return;
      if (v > 1.6) this.touchBall(p, p.dir, { T: 0.24, lead: 0.45, v: v * 0.25 });
      else { b.vx = p.vx * 0.3 + b.vx * 0.08; b.vz = p.vz * 0.3 + b.vz * 0.08; setRoll(b); p.touchT = 0; p.touchDir = p.dir; if (bs > 1.2) this.emit('touch', { p, power: 0.1 }); }
      return;
    }
    // which side of him the ball is, along the way he wants to go, and whether he is catching it up
    const cx = Math.cos(want), cz = Math.sin(want), ahead = dx * cx + dz * cz, gaining = (b.vx - p.vx) * cx + (b.vz - p.vz) * cz < 0.35;
    const turn = bs > 0.6 ? Math.abs(wrap(want - Math.atan2(b.vz, b.vx))) : Math.PI, foot = Math.abs(((p.phase * 2 + 0.5) % 1) - 0.5) * 2; // 0 = a foot is right out in front
    const cut = turn > 0.42 && p.touchT > 0.15 && dist < 1.08, due = gaining && p.touchT > 0.17 && dist < (sprint ? 0.72 : p.close ? 0.45 : 0.55);
    if (turn > 0.6 && dist > 1 && p.touchT > 0.2 && bs > 3) { const k = 1 - (4 * dt) / bs; b.vx *= k; b.vz *= k; } // a turn he saw coming: the last touch had a little less on it
    if (cut || (due && (foot < 0.3 || ahead < 0.32 || p.close))) this.touchBall(p, want);
  }

  /** How much room there is in front of him, up to 10 m. */
  space(p, ang) {
    let d = 10; const cx = Math.cos(ang), cz = Math.sin(ang);
    for (const o of this.teams[1 - p.team].players) { if (o.off) continue; const x = o.x + o.vx * 0.3 - p.x, z = o.z + o.vz * 0.3 - p.z, l = hyp(x, z); if (l < d && x * cx + z * cz > l * 0.5) d = l; }
    return d;
  }

  /**
   * One touch: play the ball so that he meets it again T seconds from now, `lead` in front of him, going the way he
   * wants. With room ahead he pushes it further and takes fewer touches; in traffic they are short and quick.
   */
  touchBall(p, ang, { T = null, lead = null, v = null, wild = 0 } = {}) {
    const b = this.ball, w = p.wish, r = this.rng, sprint = w.sprint && !p.close, auto = T === null;
    if (v === null) v = this.topSpeed(p) * Math.max(0.35, Math.min(1, w.mag));
    if (auto) {
      const room = clamp((this.space(p, ang) - 1.8) / 6, 0, 1);
      T = p.close ? 0.3 : Math.min(1.1, (sprint ? 0.5 + 0.5 * room : 0.36 + 0.34 * room) * (0.78 + 0.5 * r())) * TUNE.touch;
      if (p.prep) T = Math.min(T, 0.42); // about to pass or shoot: keep it where he can hit it
    }
    if (lead === null) lead = p.close ? 0.36 : (sprint ? 0.55 : 0.42) + 0.16 * r();
    const cx = Math.cos(ang), cz = Math.sin(ang), vx = cx * v, vz = cz * v, ag = 25 * TUNE.agility;
    const swing = hyp(vx - p.vx, vz - p.vz) / ag; // how long he needs to get going that way
    if (auto && swing > 0.2) { T = clamp(swing, 0.24, 0.52); lead = 0.42; }
    let mx = 0, mz = 0, ux = p.vx, uz = p.vz; // walk his next T seconds forward
    for (let i = 0; i < 8; i++) { const ex = vx - ux, ez = vz - uz, d = hyp(ex, ez) || 1, k = Math.min(1, ((ex * ux + ez * uz > 0 ? 13 : ag) * T) / 8 / d); ux += ex * k; uz += ez * k; mx += (ux * T) / 8; mz += (uz * T) / 8; }
    const gx = p.x + mx + cx * lead - b.x, gz = p.z + mz + cz * lead - b.z, d = hyp(gx, gz) || 0.01;
    // no touch is perfect: quicker feet, sharper turns and poorer control all make it stray
    const loose = (0.35 + hyp(p.vx, p.vz) / 11 + Math.min(swing, 0.5)) * (1.45 - p.control) * (p.close ? 0.45 : 1) + wild;
    const a = Math.atan2(gz, gx) + r.gauss() * 0.075 * loose, s = Math.min(rollReach(d, T, true) * (1 + Math.max(-0.12, r.gauss() * 0.08 * loose)), 18);
    b.vx = Math.cos(a) * s; b.vz = Math.sin(a) * s; b.vy = 0; setRoll(b, 0.8);
    p.touchT = 0; p.touchDir = ang; p.touches++;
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
      this.touchBall(p, ang, { T: 1.05, lead: 0.6 });
    } else {
      out = type === 'cut' ? p.dir + side * Math.min(a, 1.35) : ang;
      const v = type === 'cut' ? Math.max(5.4, sp * 0.85) : 3.6, k = type === 'cut' ? 0.8 : 0.9;
      p.vx = p.vx * (1 - k) + Math.cos(out) * v * k; p.vz = p.vz * (1 - k) + Math.sin(out) * v * k;
      p.dir = wrap(p.dir + rel * 0.45); p.boost = 0.4; p.skill = { type, t: 0, dur: 0.28, side };
      p.wish.x = Math.cos(out); p.wish.z = Math.sin(out); p.wish.mag = 1;
      this.touchBall(p, out, { T: 0.4, lead: 0.5 });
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
    this.owner = p; this.poss = p.team; this.receiver = null; this.land = null; this.lastTouch = p; this.shot = null;
    p.hands = hands; p.think = 0.1 + this.teams[p.team].level.think * this.rng(); p.held = 0; p.skill = null;
    for (const u of this.users) if (u.team === p.team) u.player = p;
    if (p.queued) { const q = p.queued; p.queued = null; if (!hands) return performKick(this, p, q); }
    if (hands) return;
    // First touch. How clean it is depends on the pace of the ball, its height, the man on his back and his own
    // control: a crisp pass sticks, one smashed at him bounces a yard or two away.
    const near = this.nearestOpp(p).d, hard = clamp((rel - 9) / 13, 0, 1) + (b.y > 0.5 ? 0.25 : 0) + clamp(1.8 - near, 0, 1) * 0.2, slip = hard * (1.5 - p.control);
    const st = p.stick, go = st && st.mag > 0.3 ? Math.atan2(st.z, st.x) : !this.userOf(p) && p.wish.mag > 0.3 ? Math.atan2(p.vz, p.vx) : null, ivx = b.vx, ivz = b.vz;
    p.touchT = 0; b.vy = Math.min(b.vy * 0.2, 0); if (b.y > 0.5) b.vy = -1.5; b.wx = b.wy = b.wz = 0;
    if (go !== null) { p.trap = 0.06; this.touchBall(p, go, { T: 0.42 + slip * 0.2, lead: 0.5 + slip * 0.9, v: this.topSpeed(p, { ...p.wish, sprint: false }) * 0.8, wild: slip }); }
    else { p.trap = 0.1 + slip * 0.1; b.vx = p.vx * 0.9 + (ivx - p.vx) * (0.05 + slip * 0.2) + this.rng.gauss() * slip * 0.8; b.vz = p.vz * 0.9 + (ivz - p.vz) * (0.05 + slip * 0.2) + this.rng.gauss() * slip * 0.8; }
    p.touchDir = p.dir;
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
        // No dice here: he takes it only if it has run loose and he is there first, or if it is dribbled into his feet.
        if (own.skill || own.boost > 0.6 || own.guard > 0 || this.phaseT < 0.3) continue;
        const loose = mine > 1.3 && d < 0.6 && d < mine - 0.6, into = d < 0.34 && d < mine - 0.2;
        if (loose || into) {
          this.release(own); own.cool = 0.6; this.stats[o.team].tackles++; this.emit('won', { p: o, from: own, kind: 'nick' }); this.take(o); return;
        }
      }
      return;
    }
    const speed = hyp(b.vx, b.vy, b.vz), kicker = this.lastKicker; let p = null, bs = 1e9;
    for (const q of this.players) {
      if (q.off || q.cool > 0 || q.state === 'slide' || q.state === 'down' || (q.state === 'tackle' && q.dur - q.t < 0.27)) continue;
      const d = hyp(q.x - b.x, q.z - b.z); if (d > 2) continue;
      if (q.role === 'GK' && this.inBox(b.x, b.z, q.team) && this.keeperTouch(q, speed)) return;
      if (q.state === 'dive' || q.state === 'stumble' || b.y > 2.45) continue;
      const foe = kicker && kicker.team !== q.team, user = this.userOf(q);
      if (this.receiver && q !== this.receiver && !foe && speed > 2) continue; // leave it, it's for him
      if (this.leadTo && q === this.receiver) { // it is rolling past him into space: let it run, then take it in his stride
        const L = this.leadTo, gx = L.x - b.x, gz = L.z - b.z, left = gx * b.vx + gz * b.vz > 0 ? hyp(gx, gz) : 0;
        if (left > 1.2 && hyp(b.vx - q.vx, b.vz - q.vz) > 0.9 && this.nearestOpp(q, b.x + b.vx * 0.3, b.z + b.vz * 0.3).d > 1.7) continue; // unless somebody is about to cut it out
      }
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
  /**
   * Go in for it. A standing tackle is a step and a stab at where the ball will be in a moment; a slide commits the
   * whole body. Nothing is decided here: what happens depends on what the boot meets, ball or man (tackleStep).
   */
  tackle(p, slide) {
    if (BUSY.has(p.state) || p.tackleCool > 0 || this.phase !== 'play') return false;
    const b = this.ball, sp = hyp(p.vx, p.vz), own = this.owner;
    if (slide) {
      const v = Math.max(7, sp + 2.2); let t = 0.05, x = b.x, z = b.z, far = 0;
      for (; t < 0.58; t += 0.03) { far += v * slideRate(t) * 0.03; x = b.x + b.vx * t * 0.93; z = b.z + b.vz * t * 0.93; if (hyp(x - p.x, z - p.z) < 0.85 + far) break; }
      const to = Math.atan2(z - p.z, x - p.x), st = p.stick; // he goes for the ball unless you are clearly pointing somewhere else
      p.dir = hyp(x - p.x, z - p.z) > 6 || (st?.mag > 0.6 && Math.abs(wrap(Math.atan2(st.z, st.x) - to)) > 1.3) ? (st?.mag > 0.3 ? Math.atan2(st.z, st.x) : p.dir) : to;
      this.setState(p, 'slide', SLIDE); p.tk = { slide: true, v, hit: false, aim: Math.abs(wrap(p.dir - to)) < 0.01 }; p.tackleCool = 1.5;
      this.emit('slide', { p }); return true;
    }
    const T = TACKLE.at, x = b.x + b.vx * T, z = b.z + b.vz * T, d = hyp(x - p.x, z - p.z) || 0.01, near = d < 3.2;
    if (near) p.dir = Math.atan2(z - p.z, x - p.x);
    const mine = Math.max(0, p.vx * Math.cos(p.dir) + p.vz * Math.sin(p.dir)); // his own run carries him further in
    const step = clamp((near ? d : 1.2) - 0.62, 0, 1.05 + mine * T * 0.75) / T;
    this.setState(p, 'tackle', TACKLE.dur);
    p.tk = { slide: false, hard: false, hit: false, aim: near, vx: Math.cos(p.dir) * step, vz: Math.sin(p.dir) * step };
    p.tackleCool = 0.62; p.lunge = TACKLE.dur; this.emit('swipe', { p }); return true;
  }

  /** Circle is still down as the leg goes in: put more into it. Longer reach and more force, but a mistake costs more. */
  harder(p) {
    if (p.state !== 'tackle' || !p.tk || p.tk.hard || p.tk.hit || p.dur - p.t > 0.21) return;
    p.tk.hard = true; p.tk.vx += Math.cos(p.dir) * 1.8; p.tk.vz += Math.sin(p.dir) * 1.8;
  }

  tackleStep(p) {
    const k = p.tk; if (!k || k.hit || this.phase !== 'play') return;
    const b = this.ball, own = this.owner, r = this.rng, e = p.dur - p.t;
    if (e < 0.15 && k.aim) { // the leg is still coming: he can adjust a little if the ball moves
      const t = (k.slide ? 0.3 : TACKLE.at) - e * 0.8, a = Math.atan2(b.z + b.vz * t - p.z, b.x + b.vx * t - p.x), q = clamp(wrap(a - p.dir), -5 / 60, 5 / 60);
      p.dir = wrap(p.dir + q); const c = Math.cos(q), s = Math.sin(q), vx = k.vx; if (!k.slide) { k.vx = vx * c - k.vz * s; k.vz = vx * s + k.vz * c; }
    }
    const open = k.slide ? e > 0.06 && e < 0.6 : e > 0.12 && e < 0.27;
    if (!open) { if (!k.slide && e >= 0.27 && !k.missed) { k.missed = true; p.heavy = k.hard ? 0.5 : 0.28; } return; } // swung at nothing: off balance for a moment
    if (own && (own.team === p.team || own.hands)) return;
    // the leg, as a line from the hip to the end of the boot
    const cx = Math.cos(p.dir), cz = Math.sin(p.dir), len = k.slide ? 1.2 : k.hard ? 1.12 : 0.95, wide = k.slide ? 0.36 : 0.32;
    const reach = (o) => { const x = o.x - p.x, z = o.z - p.z, s = clamp(x * cx + z * cz, 0.15, len); return { s, d: hyp(x - cx * s, z - cz * s) }; };
    const ball = reach(b), man = own ? reach(own) : null, low = b.y < (k.slide ? 0.55 : 0.75);
    const touches = low && ball.d < wide, body = man && man.d < 0.3 && man.s < len - 0.05;
    const behind = own && Math.cos(wrap(p.dir - own.dir)) > 0.6;
    if (body && (!touches || man.s < ball.s - 0.12)) { // the man is in the way of the ball
      k.hit = true; p.heavy = 0.35;
      const rash = k.slide || k.hard, chance = k.slide ? 1 : (k.hard ? 0.5 : 0.14) * (behind ? 1 : 0.55);
      if (r() < chance) return this.foul(p, own, k.slide ? behind : rash && behind);
      own.vx += cx * 0.8; own.vz += cz * 0.8; this.emit('bump', { p }); return; // he holds you off
    }
    if (!touches) return;
    k.hit = true; this.shot = null; this.receiver = null; this.passLive = false; this.flagged.clear();
    if (!own) { // a loose ball: win it if there is time to, otherwise get something on it
      if (!k.slide && this.nearestOpp(p).d > 1.3) { p.state = 'run'; return this.take(p); }
      return this.poke(p, k.slide || k.hard ? 9 : 5.5);
    }
    const away = hyp(own.x - b.x, own.z - b.z);
    if (k.slide) {
      this.release(own); own.cool = 0.9; this.stats[p.team].tackles++;
      if (hyp(own.x - p.x, own.z - p.z) < 1.5) { this.setState(own, 'down', 0.85); own.downFrom = 'fall'; } else this.setState(own, 'stumble', 0.5);
      this.emit('won', { p, from: own, kind: 'slide' });
      const fx = p.x + cx * 1.05 - b.x, fz = p.z + cz * 1.05 - b.z, f = Math.min(1, 0.3 / (hyp(fx, fz) || 1)); b.x += fx * f; b.z += fz * f; // off the end of the boot, not the shin
      return this.poke(p, Math.max(8, hyp(p.vx, p.vz) + 3.5) + r() * 1.5);
    }
    // Boot on ball. The further it is from his feet and the better your man, the cleaner you come away with it.
    const clean = 0.5 + (p.tackle - own.control) * 0.7 + clamp((away - 0.45) * 0.6, 0, 0.45) + (k.hard ? 0.12 : 0) - (own.skill ? 0.45 : 0) - (own.close ? 0.12 : 0) - (behind ? 0.2 : 0), q = r();
    if (q > clean + 0.38) { p.heavy = 0.3; b.vx += r.gauss() * 0.8; b.vz += r.gauss() * 0.8; this.emit('bump', { p }); return; } // he rides it
    this.release(own); own.cool = 0.85; this.setState(own, 'stumble', q < clean ? 0.5 : 0.34); this.stats[p.team].tackles++;
    this.emit('won', { p, from: own, kind: q < clean ? 'clean' : 'poke' });
    if (q < clean) { p.state = 'run'; p.t = 0; p.guard = 0.35; b.vx = cx * 3 + p.vx * 0.5; b.vz = cz * 3 + p.vz * 0.5; return this.take(p); }
    this.poke(p, k.hard ? 6.5 + r() * 2 : 3.2 + r() * 1.8);
  }

  /** Knock it away, on whichever side of the tackle a team-mate is better placed than an opponent. */
  poke(p, v) {
    const b = this.ball; let best = p.dir, bs = -1e9;
    for (let i = -3; i <= 3; i++) {
      const a = p.dir + i * 0.3, x = b.x + Math.cos(a) * v * 0.55, z = b.z + Math.sin(a) * v * 0.55; let us = 20, them = 20;
      for (const o of this.players) if (!o.off && o.cool <= 0 && o !== p) { const d = hyp(o.x - x, o.z - z); if (o.team === p.team) us = Math.min(us, d); else them = Math.min(them, d); }
      const s = Math.min(them, 9) - Math.min(us, 9) - Math.abs(i) * 0.5 + (Math.abs(z) > HALF_W ? -1 : 0) + this.rng(); if (s > bs) { bs = s; best = a; }
    }
    b.vx = Math.cos(best) * v; b.vz = Math.sin(best) * v; b.vy = v > 8 ? 1 : 0.3; b.wx = b.wy = b.wz = 0;
    p.cool = p.tk?.slide ? 0.7 : 0.12; this.lastTouch = p;
    this.emit('kick', { power: clamp(v / 22, 0.25, 0.5) });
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
    Object.assign(p, { state: 'run', t: 0, vx: 0, vz: 0, ax: 0, az: 0, cool: 0, tackleCool: 0, kick: null, dive: null, downFrom: null, hands: false, react: null, pending: null, queued: null, runT: 0, trap: 0, knock: 0, boost: 0, skill: null, touchT: 9, stick: null, prep: false, heavy: 0, guard: 0, lunge: 0, tk: null });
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
  kicked(p, { receiver = null, shot = null, pass = false, lead = null, land = null }) {
    const wasRestart = this.phase === 'restart' ? this.restart.type : null;
    this.release(p);
    if (wasRestart) { this.phase = 'play'; this.phaseT = 0; }
    this.kickId++; this.kickTime = this.time; this.lastTouch = p; this.lastKicker = p; this.poss = p.team; p.cool = wasRestart ? 0.7 : 0.34; p.skill = null;
    this.ball.net = null;
    this.receiver = receiver; this.leadTo = lead; this.land = land || lead; this.shot = shot; this.passLive = pass; this.ball.crossed = null;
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

