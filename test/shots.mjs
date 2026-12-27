// node test/shots.mjs : share of user shots that go in, by distance and how long Circle is held (only the keeper to beat).
import { Match } from '../src/sim/match.js';
import { emptyInput } from '../src/sim/user.js';
const N = 60;
for (const [mode, extra] of [['shot', {}], ['finesse', { r1: true }]]) for (const d of [9, 14, 19, 25, 31]) {
  const row = [];
  for (const hold of [6, 14, 24, 34, 45]) {
    let g = 0, sv = 0, off = 0;
    for (let s = 1; s <= N; s++) {
      const m = new Match({ humans: [0], practice: { opponents: 0 }, seed: s * 7 + hold }); const me = m.owner, z = ((s % 9) - 4) * 2.2; me.x = 52.5 - d; me.z = z; m.ball.x = me.x + 0.4; m.ball.z = z;
      const gk = m.teams[1].players.find((p) => p.role === 'GK'); gk.x = 50.5; gk.z = z * 0.2;
      const c = (s % 2 ? 1 : -1) * 3, l = Math.hypot(d, c - z), inp = () => Object.assign(emptyInput(), { x: d / l, z: (c - z) / l }, extra);
      for (let i = 0; i < 15; i++) m.step([Object.assign(emptyInput(), { x: 0.4, z: 0 })]);
      let res = null;
      for (let i = 0; i < 260 && !res; i++) { const q = i <= hold ? inp() : emptyInput(); q.held.shoot = i < hold; if (i === 0) q.pressed.shoot = true; if (i === hold) q.released.shoot = true; m.step([q]); for (const e of m.drain()) if (e.type === 'goal') res = 'g'; else if (e.type === 'save') res = 's'; else if (e.type === 'miss' || e.type === 'post' || e.type === 'restart') res = 'o'; }
      if (res === 'g') g++; else if (res === 's') sv++; else off++;
    }
    row.push(`${String(Math.round((g / N) * 100)).padStart(3)}% (saved ${Math.round((sv / N) * 100)}, off ${Math.round((off / N) * 100)})`);
  }
  console.log(`${mode.padEnd(8)}${d} m  `, row.join('  '));
}
