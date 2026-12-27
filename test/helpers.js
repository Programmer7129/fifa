import assert from 'node:assert/strict';

export function play(m, inputFor = () => [], onTick = () => {}) {
  let n = 0;
  while (m.phase !== 'full' && n++ < 120000) {
    if (m.phase === 'half') m.startSecondHalf();
    m.step(inputFor(m, n)); onTick(m); m.drain();
  }
  assert.equal(m.phase, 'full', `match never finished (stuck in ${m.phase}/${m.restart?.type})`);
  return m;
}
export const sane = (m) => {
  for (const o of [m.ball, ...m.players]) assert.ok(Number.isFinite(o.x + o.z + (o.vx || 0)), 'position went non-finite');
  assert.ok(m.ball.y < 60 && Math.abs(m.ball.x) < 90);
};
