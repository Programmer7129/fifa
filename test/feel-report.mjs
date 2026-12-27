// node test/feel-report.mjs : plays AI matches, measures them exactly as the real matches in tools/feel/real.json
// were measured, and prints the two side by side. This is the loop for improving the feel: change, run, compare.
import { Worker, isMainThread, parentPort, workerData } from 'node:worker_threads';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { Match } from '../src/sim/match.js';
import { collect, summarise } from '../tools/feel/measure.mjs';

function record(seed) {
  const m = new Match({ humans: [], seed, difficulty: 'hard', halfSeconds: 180 }), ball = [], live = [], pos = []; let acc = 0, n = 0;
  while (m.phase !== 'full' && n++ < 60000) {
    if (m.phase === 'half') m.startSecondHalf();
    m.step([]); m.drain(); acc += 25; if (acc < 60) continue; acc -= 60;
    const b = m.ball; ball.push(b.x, b.z, b.y - 0.11); live.push(m.phase === 'play' ? 1 : 0); for (const p of m.players) pos.push(p.off ? NaN : p.x, p.off ? NaN : p.z);
  }
  return { n: live.length, np: m.players.length, ball: Float32Array.from(ball), live: Uint8Array.from(live), pos: Float32Array.from(pos), team: m.players.map((p) => p.team), gk: m.players.map((p) => +(p.role === 'GK')) };
}

if (isMainThread) {
  const N = +process.argv[2] || 16, W = Math.min(N, availableParallelism()), all = {};
  const merge = (a, b) => { for (const k in b) if (Array.isArray(b[k])) { a[k] ||= []; for (const v of b[k]) a[k].push(v); } else merge((a[k] ||= {}), b[k]); };
  await Promise.all(Array.from({ length: W }, (_, w) => new Promise((ok, no) => { const t = new Worker(fileURLToPath(import.meta.url), { workerData: { w, W, N } }); t.on('message', (s) => merge(all, s)); t.on('error', no); t.on('exit', ok); })));
  const real = JSON.parse(readFileSync(new URL('../tools/feel/real.json', import.meta.url))).values, ours = summarise(all), f = (a) => (a ? a.slice(0, 4).map((v) => (v === null ? '   - ' : v.toFixed(1 + (Math.abs(v) < 10))).padStart(6)).join('') : '     -'.repeat(4));
  console.log(`${''.padEnd(54)}real: 25/50/75/90%        this game               middle`);
  for (const k in real) { const a = real[k], b = ours[k], r = b?.[1] / a[1]; console.log(`${k.padEnd(54)}${f(a)}  |${f(b)}   ${r ? (r > 1.25 || r < 0.8 ? '✗ ' : '✓ ') + r.toFixed(2) + 'x' : ''}`); }
} else for (let s = workerData.w + 1; s <= workerData.N; s += workerData.W) parentPort.postMessage(collect([record(s * 17)]));
