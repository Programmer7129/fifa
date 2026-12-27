import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/sim/match.js';
import { TEAMS } from '../src/sim/teams.js';
import { play, sane } from './helpers.js';

test('AI v AI matches finish with believable numbers', () => {
  const sum = { goals: 0, shots: 0, onTarget: 0, passes: 0, completed: 0, fouls: 0, corners: 0, saves: 0, tackles: 0 }, N = 12;
  for (let s = 1; s <= N; s++) {
    const m = play(new Match({ humans: [], seed: s, teams: [TEAMS[s % 4], TEAMS[(s + 1) % 4]] }), undefined, sane);
    sum.goals += m.score[0] + m.score[1];
    for (const t of m.stats) for (const k in sum) if (k in t) sum[k] += t[k];
  }
  for (const k in sum) sum[k] = +(sum[k] / N).toFixed(1);
  console.log('per match:', JSON.stringify(sum));
  assert.ok(sum.goals > 0.8 && sum.goals < 6, `goals ${sum.goals}`);
  assert.ok(sum.shots > 6 && sum.shots < 40, `shots ${sum.shots}`);
  assert.ok(sum.completed / sum.passes > 0.55, 'passing too poor');
});

test('kick-off positions are legal', () => {
  const m = new Match({ humans: [0], seed: 9 });
  for (const p of m.players) {
    if (p === m.owner) continue;
    assert.ok(p.x * m.teams[p.team].dir <= 0, `${p.name} is in the wrong half`);
    if (p.team !== m.owner.team) assert.ok(Math.hypot(p.x, p.z) >= 9.14, `${p.name} is in the circle`);
  }
});
