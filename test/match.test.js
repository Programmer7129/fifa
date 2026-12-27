import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { Match } from '../src/sim/match.js';

test('AI v AI matches finish with believable numbers', async () => {
  // twelve full matches, checked every tick, spread over the CPU cores
  const { stdout } = await promisify(execFile)(process.execPath, [fileURLToPath(new URL('./balance.mjs', import.meta.url)), '12', '--json']);
  const all = JSON.parse(stdout), sum = {}; for (const k of ['goals', 'shots', 'onTarget', 'passes', 'completed', 'fouls', 'corners', 'saves', 'tackles']) sum[k] = +all[k].toFixed(1);
  console.log('per match:', JSON.stringify(sum));
  assert.ok(sum.goals > 0.8 && sum.goals < 6, `goals ${sum.goals}`);
  assert.ok(sum.shots > 6 && sum.shots < 40, `shots ${sum.shots}`);
  assert.ok(sum.completed / sum.passes > 0.6, 'passing too poor');
});

test('kick-off positions are legal', () => {
  const m = new Match({ humans: [0], seed: 9 });
  for (const p of m.players) {
    if (p === m.owner) continue;
    assert.ok(p.x * m.teams[p.team].dir <= 0, `${p.name} is in the wrong half`);
    if (p.team !== m.owner.team) assert.ok(Math.hypot(p.x, p.z) >= 9.14, `${p.name} is in the circle`);
  }
});
