import test from 'node:test';
import assert from 'node:assert/strict';
import { rollSolve, lobSolve, makeBall, stepBall } from '../src/sim/ball.js';

test('ground pass solver lands at the requested speed', () => {
  const b = makeBall(); const { v0 } = rollSolve(20, 5); b.vx = v0;
  while (b.x < 20 && b.vx > 0.1) stepBall(b, 1 / 60);
  assert.ok(Math.abs(b.vx - 5) < 0.7, `arrived at ${b.vx}`);
});

test('lob solver drops the ball on target', () => {
  const b = makeBall(); Object.assign(b, lobSolve(b, 30, 10, 0.5, 0.7));
  while (b.vy > 0 || b.y > 0.5) stepBall(b, 1 / 60);
  assert.ok(Math.hypot(b.x - 30, b.z - 10) < 1.5, `landed at ${b.x},${b.z}`);
});

test('a ball struck into the goal counts, one over the bar does not', () => {
  for (const [y, goal] of [[1, true], [3.2, false]]) {
    const b = makeBall(); Object.assign(b, { x: 50, y, vx: 30, vy: 1 });
    while (!b.crossed) stepBall(b, 1 / 60);
    assert.equal(b.crossed.goal, goal);
  }
});
