// node test/bot.mjs [level] : a simple bot plays through the human controls, to check the game is winnable and not trivial.
import { Match } from '../src/sim/match.js';
import { laneBlock } from '../src/sim/kicks.js';
import { emptyInput } from '../src/sim/user.js';
// AUTO=ball or AUTO=defend hands that half of the job to the AI, to see which side of the bot is weak.
const AUTO = process.env.AUTO || '', level = process.argv[2] || 'normal', N = 8, tot = { f: 0, a: 0, shots: 0, against: 0, passes: 0, done: 0, tackles: 0 };
for (let s = 1; s <= N; s++) {
  const m = new Match({ humans: [0], seed: s * 31, difficulty: level }); let held = null, left = 0, n = 0, wait = 0, aim = [1, 0], len = 10;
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
        if (held) { i.x = aim[0]; i.z = aim[1]; } else if (d < 21) { aim = [dir * 0.7, m.rng() < 0.5 ? -0.7 : 0.7]; press('shoot', 0.42); } else if (near.d < 3.2 || m.phase === 'restart') {
          let bs = -1e9;
          for (const q of m.active(0)) {
            const D = Math.hypot(q.x - p.x, q.z - p.z); if (q === p || D < 5 || D > 32) continue;
            const s = Math.min(m.nearestOpp(q).d, 7) + (q.x - p.x) * dir * 0.2 - laneBlock(m, 0, p.x, p.z, q.x, q.z) * 5; if (s > bs) { bs = s; aim = [(q.x - p.x) / D, (q.z - p.z) / D]; len = D; }
          }
          press('pass', Math.max(0.03, ((len - 9) / 30) * 0.85));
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
    m.step([i]); m.drain(); m.users = us;
    if (m.owner?.team === 0) us[0].player = m.owner;
  }
  tot.f += m.score[0]; tot.a += m.score[1]; tot.shots += m.stats[0].shots; tot.against += m.stats[1].shots; tot.passes += m.stats[0].passes; tot.done += m.stats[0].completed; tot.tackles += m.stats[0].tackles;
}
console.log(level, AUTO, Object.entries(tot).map(([k, v]) => `${k}=${(v / N).toFixed(1)}`).join(' '));
