import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/sim/match.js';
import { emptyInput } from '../src/sim/user.js';
import { TUNE, TUNE_SPEC, applyTune, resetTune } from '../src/sim/tune.js';
import { play, sane } from './helpers.js';

test('no Tuning setting can break the match', () => {
  const keys = Object.keys(TUNE_SPEC);
  for (let s = 0; s < 6; s++) {
    const o = {}; keys.forEach((k, i) => { o[k] = TUNE_SPEC[k][s === 0 ? 2 : s === 1 ? 3 : (i * 7 + s * 3) % 2 ? 2 : 3]; }); applyTune(o);
    mash(new Match({ humans: [0], seed: 40 + s, halfSeconds: 45 }), s);
  }
  resetTune(); assert.deepEqual(TUNE, Object.fromEntries(keys.map((k) => [k, TUNE_SPEC[k][1]])));
});

test('a human mashing buttons cannot break the match', () => { for (let s = 1; s <= 4; s++) mash(new Match({ humans: [0], seed: s * 7 }), s); });

test('nor can one in the training ground', () => {
  const m = new Match({ humans: [0], seed: 2, practice: { opponents: 10 } }); let n = 0;
  mash(m, 3, (m) => { if (n++ > 12000) m.phase = 'full'; if (n % 1500 === 0) m.practiceStart([0, 22, 33][(n / 1500) % 3]); });
});

function mash(m, s, tick = () => {}) {
  const btn = ['pass', 'shoot', 'lob', 'through', 'l1', 'rs'];
  let held = {};
  play(m, (m, n) => {
    const i = emptyInput(), r = m.rng;
    i.x = Math.sin(n / 90 + s); i.z = Math.cos(n / 70); i.sprint = n % 300 < 150; i.rx = i.z; i.rz = -i.x; i.r1 = n % 400 < 60; i.jockey = n % 500 < 50;
    for (const b of btn) if (r() < 0.03) { if (held[b]) { i.released[b] = true; held[b] = false; } else { i.pressed[b] = true; held[b] = true; } }
    i.held = { ...held };
    return [i];
  }, (m) => { sane(m); tick(m); });
}

test('an idle human still gets a finished match', () => { play(new Match({ humans: [0], seed: 3 }), undefined, sane); });
