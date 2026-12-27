import test from 'node:test';
import assert from 'node:assert/strict';
import { rollSolve, lobSolve, shotSolve, makeBall, stepBall, setRoll } from '../src/sim/ball.js';

/** Step until `done`, but never for ever. */
const until = (b, done, dt = 1 / 60) => { for (let i = 0; i < 4000; i++) { if (done()) return; stepBall(b, dt); } assert.fail('ball never got there'); };
const near = (a, b, tol, what) => assert.ok(Math.abs(a - b) < tol, `${what}: got ${a.toFixed(2)}, wanted ${b}`);

test('a pass covers the distance and arrives at the requested pace', () => {
  for (const [d, va] of [[8, 9], [20, 5], [38, 8]]) {
    const b = makeBall(), { v0, t } = rollSolve(d, va); b.vx = v0; setRoll(b); let n = 0;
    while (b.x < d && n++ < 600) stepBall(b, 1 / 60);
    near(b.vx, va, 0.4, `speed after ${d} m`); near(n / 60, t, 0.08, 'time');
  }
});
test('a lob drops on its target, with and without backspin', () => {
  for (const back of [0, 30]) {
    const b = makeBall(); Object.assign(b, lobSolve(b, 30, 10, 0.5, 0.7, back));
    until(b, () => b.vy <= 0 && b.y <= 0.5);
    near(b.x, 30, 1, 'x'); near(b.z, 10, 0.6, 'z');
  }
});
test('straight and curled shots go through the point aimed at', () => {
  for (const side of [0, 45, -45]) for (const v of [23, 31]) {
    const b = makeBall(); Object.assign(b, { x: 32, z: -8 }); Object.assign(b, shotSolve(b, 52.5, 1.5, 3, v, side));
    let bend = 0; const z0 = b.z, sl = b.vz / b.vx;
    until(b, () => { bend = Math.max(bend, Math.abs(b.z - (z0 + sl * (b.x - 32)))); return b.x >= 52.5; }, 1 / 240);
    near(b.y, 1.5, 0.3, 'height'); near(b.z, 3, 0.25, 'side'); if (side) assert.ok(bend > 0.8, `only bent ${bend}`);
  }
});
test('backspin checks on landing and topspin runs on', () => {
  const run = (wz) => { const b = makeBall(); Object.assign(b, { y: 1.5, vx: 12, wz }); until(b, () => b.bounced); const x = b.x; for (let i = 0; i < 90; i++) stepBall(b, 1 / 60); return b.x - x; };
  const [back, none, top] = [run(60), run(0), run(-140)];
  assert.ok(back < none - 0.4 && top > none + 1, `ran ${back.toFixed(1)}, ${none.toFixed(1)}, ${top.toFixed(1)}`);
});
test('inside the frame is a goal, over the bar is not, and the net holds the ball', () => {
  for (const [y, goal] of [[1, true], [3.2, false]]) {
    const b = makeBall(); Object.assign(b, { x: 50, y, vx: 30, vy: 1 }); until(b, () => b.crossed);
    assert.equal(b.crossed.goal, goal);
    if (goal) { for (let i = 0; i < 200; i++) stepBall(b, 1 / 60); assert.ok(b.x > 52.5 && b.x < 54.8); assert.ok(b.net.power > 20); }
  }
});
