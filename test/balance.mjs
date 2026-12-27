// node test/balance.mjs [matches] [--json] : AI v AI averages for tuning, spread over CPU cores.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';
import { Match } from '../src/sim/match.js';
import { TEAMS } from '../src/sim/teams.js';
import { sane } from './helpers.js';

function run(k) {
  const s = {}, add = (q, v = 1) => { s[q] = (s[q] || 0) + v; };
  const m = new Match({ humans: [], seed: k * 13, teams: [TEAMS[k % 4], TEAMS[(k + 1) % 4]] });
  let n = 0, open = null;
  while (m.phase !== 'full' && n++ < 150000) {
    if (m.phase === 'half') m.startSecondHalf();
    m.step(); sane(m);
    if (open && m.owner) { add(`${open.type}:${m.owner.team === open.team ? 'ok' : 'lost'}`); open = null; }
    for (const e of m.drain()) {
      if (e.type === 'restart') { add('r.' + e.kind); if (open) add(`${open.type}:dead`); open = null; } else if (e.type === 'cut') continue;
      else add('e.' + e.type);
      if (e.type === 'shot') { const d = Math.hypot(m.goalX(e.p.team) - e.p.x, e.p.z); add('shotDistSum', d); open = null; }
      if (e.type === 'kick' && e.p) { if (open) add(`${open.type}:rekick`); open = { type: e.p.kick?.type === 'header' ? 'header' : m.ball.vy > 2.5 ? 'lob' : 'ground', team: e.p.team }; }
    }
  }
  if (m.phase !== 'full') throw new Error(`match never finished (stuck in ${m.phase}/${m.restart?.type})`);
  add('goals', m.score[0] + m.score[1]);
  for (const t of m.stats) for (const q in t) add(q, t[q]);
  return s;
}

if (isMainThread) {
  const N = +process.argv[2] || 40, W = Math.min(N, availableParallelism()), all = {};
  await Promise.all(Array.from({ length: W }, (_, w) => new Promise((res, rej) => {
    const wk = new Worker(fileURLToPath(import.meta.url), { workerData: { w, W, N } });
    wk.on('message', (s) => { for (const q in s) all[q] = (all[q] || 0) + s[q]; }); wk.on('error', rej); wk.on('exit', res);
  })));
  if (process.argv.includes('--json')) { for (const q in all) all[q] /= N; console.log(JSON.stringify(all)); process.exit(); }
  const avg = Object.keys(all).sort().map((q) => `${q}=${(all[q] / N).toFixed(1)}`);
  console.log(avg.join('  '), `\nshotDist=${(all.shotDistSum / all.shots).toFixed(1)}  completion=${(all.completed / all.passes).toFixed(2)}`);
} else {
  for (let k = workerData.w + 1; k <= workerData.N; k += workerData.W) parentPort.postMessage(run(k));
}
