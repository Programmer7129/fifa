// node test/bot.mjs [level] : a simple bot plays through the human controls, to check the game is winnable and not trivial.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { Match } from '../src/sim/match.js';
import { laneBlock, pickThrough, headStart } from '../src/sim/kicks.js';
import { emptyInput } from '../src/sim/user.js';
// AUTO=ball or AUTO=defend hands that half of the job to the AI, to see which side of the bot is weak.
// LAG=15 delays its inputs by that many ticks and makes its aim shaky, which is closer to a person.
const LAG = +process.env.LAG || 0, late = [];
const AUTO = process.env.AUTO || '', level = process.argv[2] || workerData?.level || 'normal', N = 12, W = 4, tot = { f: 0, a: 0, shots: 0, against: 0, passes: 0, done: 0, tackles: 0, aiPasses: 0, aiDone: 0, aiTackles: 0, poss: 0, aiPoss: 0 };
if (isMainThread) await Promise.all(Array.from({ length: W }, (_, w) => new Promise((res, rej) => {
  const k = new Worker(fileURLToPath(import.meta.url), { workerData: { w, level } });
  k.on('message', (t) => { for (const q in t) tot[q] += t[q]; }); k.on('error', rej); k.on('exit', res);
})));
else for (let s = workerData.w + 1; s <= N; s += W) {
  const m = new Match({ humans: [0], seed: s * 31, difficulty: level }); let held = null, left = 0, n = 0, wait = 0, aim = [1, 0];
  while (m.phase !== 'full' && n++ < 90000) {
    if (m.phase === 'half') m.startSecondHalf();
    const i = emptyInput(), p = m.users[0].player, own = m.owner, dir = m.teams[0].dir, press = (b, t) => { if (!held && wait <= 0) { held = b; left = t; i.pressed[b] = true; } };
    wait -= 1 / 60;
    if (p) {
      if (own === p) {
        // steer around the nearest men, look for the most open team-mate when closed down
        const gx = m.goalX(0), d = Math.hypot(gx - p.x, p.z), near = m.nearestOpp(p), ga = Math.atan2(-p.z, gx - p.x);
        let best = -1e9;
        for (let k = 0; k < 12; k++) {
          const a = (k / 12) * 6.283, x = p.x + Math.cos(a) * 4, z = p.z + Math.sin(a) * 4;
          const s = Math.cos(a - ga) * 2 + Math.min(m.nearestOpp(p, x, z).d, 5) * 0.5 - (Math.abs(z) > 32 || Math.abs(x) > 51 ? 9 : 0);
          if (s > best) { best = s; i.x = Math.cos(a); i.z = Math.sin(a); }
        }
        i.sprint = near.d > 3;
        if (held) { i.x = aim[0]; i.z = aim[1]; } else if (d < 21) { const c = (m.rng() < 0.5 ? -1 : 1) * 2.7; aim = [(gx - p.x) / 30, (c - p.z) / 30]; const l = Math.hypot(...aim); aim = aim.map((v) => v / l); press('shoot', 0.24 + m.rng() * 0.2); } else if (near.d < 3.2 || m.phase === 'restart') {
          let bs = -1e9;
          for (const q of m.active(0)) {
            const D = Math.hypot(q.x - p.x, q.z - p.z); if (q === p || D < 5 || D > 32) continue;
            const s = Math.min(m.nearestOpp(q).d, 7) + (q.x - p.x) * dir * 0.2 - laneBlock(m, 0, p.x, p.z, q.x, q.z) * 5; if (s > bs) { bs = s; aim = [(q.x - p.x) / D, (q.z - p.z) / D]; }
          }
          // Triangle when somebody would win the race to it, otherwise Square or X, held longer for a man further away
          const D = Math.hypot(...aim) && m.active(0).reduce((b, q) => { const d = Math.hypot(q.x - p.x, q.z - p.z), c = ((q.x - p.x) * aim[0] + (q.z - p.z) * aim[1]) / (d || 1); return q !== p && c > 0.98 ? Math.min(b, d) : b; }, 40);
          const go = m.phase === 'play' && !p.hands && pickThrough(m, p, dir, -p.z / 60, 0.35);
          if (go && p.x * dir > -15 && headStart(m, 0, go) > 0.25 && laneBlock(m, 0, p.x, p.z, go.x, go.z) < 0.5) { aim = [go.x - p.x, go.z - p.z]; const l = Math.hypot(...aim); aim = aim.map((v) => v / l); press('through', 0.17); } else press('pass', 0.07 + D * 0.0045);
        }
      } else if (!own && m.phase === 'play') {
        const c = m.intercept(p), dx = c.x - p.x, dz = c.z - p.z, d = Math.hypot(dx, dz) || 1; i.x = dx / d; i.z = dz / d; i.sprint = d > 2;
      } else if (own && own.team === 1) {
        const dx = m.ball.x - dir * 1.2 - p.x, dz = m.ball.z - p.z, d = Math.hypot(dx, dz) || 1; i.x = dx / d; i.z = dz / d; i.sprint = d > 2.5; if (d < 1.4) press('shoot', 0.05); if (d > 14) i.pressed.l1 = n % 30 === 0;
      }
    }
    if (held) { i.held[held] = true; left -= 1 / 60; if (left <= 0) { i.held[held] = false; i.released[held] = true; held = null; wait = 0.4; } }
    if (AUTO === 'ball') m.userOf = (q) => (q === m.owner ? null : m.users.find((u) => u.player === q) || null);
    const us = m.users;
    if (AUTO === 'defend' && own?.team !== 0) m.users = [];
    let act = i;
    if (LAG) { const a = Math.sin(n / 37) * 0.25, { x, z } = i; i.x = x * Math.cos(a) - z * Math.sin(a); i.z = x * Math.sin(a) + z * Math.cos(a); late.push(i); act = late.length > LAG ? late.shift() : emptyInput(); }
    m.step([act]); m.drain(); m.users = us;
    if (m.owner?.team === 0) us[0].player = m.owner;
  }
  tot.f += m.score[0]; tot.a += m.score[1]; tot.shots += m.stats[0].shots; tot.against += m.stats[1].shots; tot.passes += m.stats[0].passes; tot.done += m.stats[0].completed; tot.tackles += m.stats[0].tackles;
  tot.aiPasses += m.stats[1].passes; tot.aiDone += m.stats[1].completed; tot.aiTackles += m.stats[1].tackles; tot.poss += m.stats[0].poss; tot.aiPoss += m.stats[1].poss;
}
if (!isMainThread) parentPort.postMessage(tot);
else console.log(level, AUTO, Object.entries(tot).map(([k, v]) => `${k}=${(v / N).toFixed(1)}`).join(' '));
