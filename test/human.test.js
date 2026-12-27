import test from 'node:test';
import { Match } from '../src/sim/match.js';
import { emptyInput } from '../src/sim/user.js';
import { play, sane } from './helpers.js';

test('a human mashing buttons cannot break the match', () => {
  const btn = ['pass', 'shoot', 'lob', 'through', 'l1', 'rs'];
  for (let s = 1; s <= 4; s++) {
    let held = {};
    const m = new Match({ humans: [0], seed: s * 7 });
    play(m, (m, n) => {
      const i = emptyInput(), r = m.rng;
      i.x = Math.sin(n / 90 + s); i.z = Math.cos(n / 70); i.sprint = n % 300 < 150; i.rx = i.z; i.r1 = n % 400 < 60; i.jockey = n % 500 < 50;
      for (const b of btn) if (r() < 0.03) { if (held[b]) { i.released[b] = true; held[b] = false; } else { i.pressed[b] = true; held[b] = true; } }
      i.held = { ...held };
      return [i];
    }, sane);
  }
});

test('an idle human still gets a finished match', () => { play(new Match({ humans: [0], seed: 3 }), undefined, sane); });
