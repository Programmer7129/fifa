import test from 'node:test';
import assert from 'node:assert/strict';
import { Match } from '../src/sim/match.js';
import { emptyInput } from '../src/sim/user.js';
import { makeRng } from '../src/sim/constants.js';

const ang = (a, b) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
const drill = (seed, opponents = 0) => { const m = new Match({ humans: [0], practice: { opponents }, seed }); for (let i = 0; i < 20; i++) m.step([emptyInput()]); return m; };
/** Hold a button for n ticks with the stick at (x,z), then let go. */
function press(m, btn, n, x, z, extra = {}) {
  for (let i = 0; i <= n; i++) {
    const inp = Object.assign(emptyInput(), { x, z }, extra); inp.held[btn] = i < n; if (i === 0) inp.pressed[btn] = true; if (i === n) inp.released[btn] = true;
    m.step([inp]);
  }
}
const idle = (m, x = 0, z = 0) => m.step([Object.assign(emptyInput(), { x, z })]);
/** A spread of team-mates around the user; returns the one the stick will point at. */
function scatter(m, r) {
  const me = m.users[0].player; me.x = m.ball.x = 0; me.z = m.ball.z = 0; m.ball.x = 0.4;
  const others = m.active(0).filter((p) => p !== me && p.role !== 'GK');
  others.forEach((p, i) => { const a = (i / others.length) * 6.283 + (r() - 0.5) * 0.3, d = 9 + r() * 19; p.x = Math.cos(a) * d; p.z = Math.sin(a) * d; p.vx = p.vz = 0; });
  return others[Math.floor(r() * others.length)];
}

for (const [btn, name] of [['pass', 'X'], ['lob', 'Square']]) test(`${name} finds the team-mate the stick points at, however long it is held`, () => {
  const r = makeRng(5); let right = 0, got = 0; const N = 80, times = [];
  for (let k = 0; k < N; k++) {
    const m = drill(k + 1), want = scatter(m, r), me = m.users[0].player, a = Math.atan2(want.z - me.z, want.x - me.x) + (r() - 0.5) * 0.14;
    press(m, btn, 6 + Math.floor(r() * 18), Math.cos(a), Math.sin(a));
    let n = 0; while (!m.receiver && n++ < 40) idle(m);
    const to = m.receiver; if (to && ang(Math.atan2(to.z - me.z, to.x - me.x), a) < 0.2) right++;
    n = 0; while (!m.owner && m.phase === 'play' && n++ < 300) idle(m);
    if (m.owner === to) { got++; times.push(n / 60); }
  }
  console.log(`${name}: right man ${right}/${N}, under control ${got}/${N}, ${(times.reduce((a, b) => a + b, 0) / times.length).toFixed(2)} s on average`);
  assert.ok(right >= N * 0.95 && got >= N * 0.97);
});

test('only a very light tap at a distant man falls short, and he comes to fetch it', () => {
  const run = (ticks) => {
    const m = drill(3), me = m.users[0].player, q = m.players[7]; for (const p of m.active(0)) if (p !== me && p !== q) { p.x = -30; p.z = -20 + p.k * 4; }
    me.x = 0; me.z = 0; m.ball.x = 0.4; m.ball.z = 0; q.x = 34; q.z = 0; q.vx = q.vz = 0;
    press(m, 'pass', ticks, 1, 0); let n = 0; while (!m.receiver && n++ < 40) idle(m); const x0 = q.x; n = 0; while (!m.owner && n++ < 400) idle(m);
    assert.equal(m.owner, q); return x0 - q.x;
  };
  const tap = run(1), normal = run(15);
  console.log(`receiver came ${tap.toFixed(1)} m for a tap, ${normal.toFixed(1)} m for a normal press`);
  assert.ok(tap > 7 && normal < 6);
});

test('while a pass is coming the receiver is locked: the stick cannot move him', () => {
  for (const btn of ['pass', 'lob', 'through']) {
    const path = (x, z) => { const m = drill(8), me = m.users[0].player, q = m.players[10]; q.x = 18; q.z = 9; q.vx = q.vz = 0; press(m, btn, 9, 0.89, 0.45); let n = 0; while (!m.receiver && n++ < 40) idle(m, 0.89, 0.45); const who = m.receiver, out = []; assert.notEqual(who, me);
      while (!m.owner && n++ < 400) { idle(m, x, z); assert.equal(m.users[0].player, who); out.push([who.x, who.z]); } assert.equal(m.owner, who); return out; };
    const a = path(0, 0), b = path(-1, 0), c = path(0, -1);
    assert.deepEqual(a, b); assert.deepEqual(a, c);
  }
});

test('control comes straight back once the ball is at his feet', () => {
  const m = drill(8); press(m, 'pass', 9, 0.89, 0.45); let n = 0; while (!m.receiver && n++ < 40) idle(m); while (!m.owner && n++ < 400) idle(m, 0, -1);
  const p = m.owner; for (let i = 0; i < 40; i++) idle(m, 0, -1);
  assert.equal(m.owner, p); assert.ok(p.vz < -4, `only ${p.vz.toFixed(1)} m/s the way the stick points after 0.67 s`);
});

test('shots get steadily harder and higher the longer Circle is held', () => {
  const out = [3, 10, 18, 27, 46].map((n) => { let v = 0, h = 0; for (let s = 1; s <= 8; s++) { const m = drill(s); m.players.forEach((p) => { if (p.team) p.off = true; }); const me = m.users[0].player; me.x = 32; me.z = 0; m.ball.x = 32.4; m.ball.z = 0; press(m, 'shoot', n, 1, 0.12); let k = 0; while (!m.shot && k++ < 60) idle(m, 1, 0.12); v += Math.hypot(m.ball.vx, m.ball.vy, m.ball.vz) / 8; while (m.ball.x < 50 && k++ < 300) idle(m); h += m.ball.y / 8; } return [v, h]; });
  console.log('shot speed (m/s) and height near goal by hold:', out.map(([v, h]) => `${v.toFixed(0)}/${h.toFixed(1)}`).join('  '));
  for (let i = 1; i < 5; i++) assert.ok(out[i][0] > out[i - 1][0] + 0.5);
  assert.ok(out[4][0] > out[0][0] * 1.6 && out[4][1] > 1.9 && out[0][1] < 0.8);
});

test('dribbling: the ball stays with the runner through sharp turns, in separate touches', () => {
  for (const [name, extra, lo, hi] of [['close', { r1: true }, 0.2, 0.9], ['jog', {}, 0.3, 1.2], ['sprint', { sprint: true }, 0.4, 2.2]]) {
    let far = 0, near = 9, touches = 0, kept = 0, sum = 0, n = 0, speed = 0; const r = makeRng(9);
    for (let s = 1; s <= 12; s++) {
      const m = drill(s); m.players.forEach((p) => { if (p !== m.owner && p.role !== 'GK') p.x = -45; }); const me = m.owner; let a = 0;
      for (let i = 0; i < 360; i++) {
        if (i % 45 === 0) a = i % 90 ? a + (r() < 0.5 ? 1 : -1) * (0.8 + r() * 2.3) : Math.atan2(-me.z, -me.x) + (r() - 0.5);
        m.step([Object.assign(emptyInput(), { x: Math.cos(a), z: Math.sin(a) }, extra)]);
        for (const e of m.drain()) if (e.type === 'touch') touches++;
        const d = Math.hypot(m.ball.x - me.x, m.ball.z - me.z); far = Math.max(far, d); near = Math.min(near, d); sum += d; speed += Math.hypot(me.vx, me.vz); n++;
      }
      if (m.owner === me) kept++;
    }
    console.log(`${name}: kept ${kept}/12, ball ${(sum / n).toFixed(2)} m away on average, ${far.toFixed(2)} at most, ${(touches / (n / 60)).toFixed(1)} touches/s, ${(speed / n).toFixed(1)} m/s`);
    assert.equal(kept, 12); assert.ok(sum / n > lo && far < hi + 0.8 && sum / n < hi);
  }
});

test('a turn is quick: from a run to the opposite direction in under half a second', () => {
  const m = drill(2); const me = m.owner; for (let i = 0; i < 60; i++) idle(m, 1, 0); const v = me.vx; let n = 0; while (me.vx > -v * 0.6 && n++ < 100) idle(m, -1, 0);
  console.log(`run ${v.toFixed(1)} m/s, reversed in ${(n / 60).toFixed(2)} s`); assert.ok(v > 5.5 && n < 32);
});

test('a skill move past a defender diving in usually beats him', () => {
  let beat = 0, kept = 0; const N = 40;
  for (let s = 1; s <= N; s++) {
    const m = drill(s, 1), me = m.owner, d = m.active(1).find((p) => p.role !== 'GK'); me.x = 0; me.z = 0; m.ball.x = 0.5; d.x = 6; d.z = 0;
    let n = 0; while (Math.hypot(d.x - me.x, d.z - me.z) > 2.4 && n++ < 90) idle(m, 1, 0);
    const i = Object.assign(emptyInput(), { x: 0.7, z: 0.7, rz: 1 }); i.pressed.rs = true; m.step([i]); let b = false;
    for (n = 0; n < 50; n++) { m.step([Object.assign(emptyInput(), { x: 0.8, z: 0.6, sprint: true })]); b ||= m.drain().some((e) => e.type === 'beaten'); }
    if (b) beat++; if (m.owner === me) kept++;
  }
  console.log(`defender wrong-footed ${beat}/${N}, ball kept ${kept}/${N}`); assert.ok(kept >= N * 0.6);
});

test('the ball leaves the foot soon after the button is released, even at a sprint', () => {
  for (const [name, extra] of [['standing', null], ['jog', {}], ['sprint', { sprint: true }]]) for (const [btn, hold, limit] of [['pass', 6, 0.4], ['shoot', 20, 0.45]]) { // at a sprint he may first have to reach the ball
    const t = [];
    for (let s = 1; s <= 30; s++) {
      const m = drill(s); m.players.forEach((p) => { if (p.team) p.off = true; }); for (let i = 0; i < 60 + s * 3; i++) m.step([Object.assign(emptyInput(), extra ? { x: 1 } : {}, extra)]);
      const id = m.kickId; press(m, btn, hold, 1, 0, extra || {}); let n = 0; while (m.kickId === id && n++ < 90) m.step([Object.assign(emptyInput(), extra ? { x: 1 } : {}, extra)]); t.push(n / 60);
    }
    t.sort((a, b) => a - b); const med = t[15], worst = t[29];
    console.log(`${name} ${btn}: ${med.toFixed(2)} s typical, ${worst.toFixed(2)} s worst`);
    assert.ok(worst <= limit, `${name} ${btn} took ${worst.toFixed(2)} s`);
  }
});

test('Triangle rolls the ball in front of the runner, further for a longer hold, and he gets it', () => {
  const run = (ticks) => { let lead = 0, got = 0; for (let s = 1; s <= 20; s++) { const m = drill(s), me = m.users[0].player, q = m.players[10]; for (const p of m.active(0)) if (p !== me && p !== q) { p.x = -30; } m.players.forEach((p) => { if (p.team) p.off = true; }); me.x = 0; me.z = 0; m.ball.x = 0.4; m.ball.z = 0; q.x = 14; q.z = 6; q.vx = q.vz = 0;
    press(m, 'through', ticks, 0.92, 0.39); let n = 0; while (!m.receiver && n++ < 40) idle(m); assert.equal(m.receiver, q); const x0 = q.x; n = 0; while (!m.owner && m.phase === 'play' && n++ < 400) idle(m); if (m.owner === q) got++; lead += (q.x - x0) / 20; } return [lead, got]; };
  const [a, g1] = run(4), [b, g2] = run(28); console.log(`through ball: runner gained ${a.toFixed(1)} m on a tap, ${b.toFixed(1)} m on a long hold`);
  assert.ok(a > 3 && b > a + 3 && g1 + g2 >= 39);
});

// ------------------------------------------------------------------ how long you hold it matters
/** One team-mate d metres dead ahead: hold the button for n ticks and see what the ball does. */
function played(btn, n, d, seed = 1, run = 0) {
  const m = drill(seed), me = m.users[0].player, q = m.players[7]; for (const p of m.active(0)) if (p !== me && p !== q) { p.x = -35; p.z = -20 + p.k * 4; }
  me.x = -20; me.z = 0; m.ball.x = -19.6; m.ball.z = 0; m.ball.vx = m.ball.vz = 0; q.x = -20 + d; q.z = 0; q.vx = run; q.vz = 0;
  const id = m.kickId, still = () => { if (!run) { q.x = -20 + d; q.z = 0; q.vx = q.vz = 0; } }; let i = 0;
  for (; m.kickId === id && i < 90; i++) { still(); const inp = Object.assign(emptyInput(), { x: 1 }); inp.held[btn] = i < n; if (!i) inp.pressed[btn] = true; if (i === n) inp.released[btn] = true; m.step([inp]); }
  const x0 = q.x, t0 = m.time, v0 = Math.hypot(m.ball.vx, m.ball.vz); let land = null, v = 0; i = 0;
  while (!m.owner && m.phase === 'play' && i++ < 500) { v = Math.hypot(m.ball.vx, m.ball.vz); idle(m); if (land === null && m.time - t0 > 0.1 && m.ball.y < 0.14) land = m.ball.x + 20; }
  return { v0, v, land: land ?? m.ball.x + 20, gained: q.x - x0, t: m.time - t0, got: m.owner === q };
}
const rising = (a, step) => a.every((v, i) => !i || v > a[i - 1] + step);

test('X, Square and Triangle each do clearly more the longer they are held, and still find the man', () => {
  const avg = (btn, n, d, key, run) => { let s = 0; for (let k = 1; k <= 8; k++) { const r = played(btn, n, d, k, run); assert.ok(r.got, `${btn} held ${n} ticks was not collected`); s += r[key] / 8; } return s; };
  const holds = [4, 8, 13, 24], x = holds.map((n) => avg('pass', n, 18, 'v')), sq = holds.map((n) => avg('lob', n, 30, 'land')), tr = [4, 11, 24].map((n) => avg('through', n, 12, 'gained', 4));
  console.log(`X arrives at ${x.map((v) => v.toFixed(1)).join(' / ')} m/s; Square lands at ${sq.map((v) => v.toFixed(0)).join(' / ')} m; Triangle sends him ${tr.map((v) => v.toFixed(0)).join(' / ')} m`);
  assert.ok(rising(x, 1.5) && rising(sq, 2) && rising(tr, 3));
});

test('of two men in the same direction, the hold picks which one a lofted pass is for', () => {
  const to = (n) => { const m = drill(2), me = m.users[0].player, a = m.players[7], b = m.players[8]; for (const p of m.active(0)) if (![me, a, b].includes(p)) { p.x = -35; p.z = -20 + p.k * 4; }
    me.x = -20; me.z = 0; m.ball.x = -19.6; m.ball.z = 0; a.x = -4; a.z = 1; b.x = 20; b.z = -2; press(m, 'lob', n, 1, 0); let i = 0; while (!m.receiver && i++ < 40) idle(m); return m.receiver === a ? 'near' : m.receiver === b ? 'far' : '?'; };
  assert.deepEqual([to(4), to(20)], ['near', 'far']);
});

// ------------------------------------------------------------------ winning it back
/** The user closes in on a man who just keeps running with the ball, and presses a button once in range. */
function challenge(btn, from, seed, press = true) {
  const m = new Match({ humans: [0, 1], seed }); m.phase = 'play'; m.phaseT = 1; m.restart = null; const me = m.teams[0].players[5], o = m.teams[1].players[9];
  for (const p of m.players) if (p !== me && p !== o && p.role !== 'GK') { p.x = p.team ? -45 : 45; p.z = (p.k - 5) * 5; }
  if (m.owner) m.release(m.owner); Object.assign(o, { x: 15, z: 0, dir: Math.PI, vx: -5.5, vz: 0 }); Object.assign(m.ball, { x: 14.4, z: 0, y: 0.11 }); m.take(o);
  const front = from === 'front'; Object.assign(me, { x: front ? 1 : 18, z: 0, dir: front ? 0 : Math.PI, vx: front ? 0 : -5.5, vz: 0 }); let at = -1, out = 'nothing', acted = false;
  for (let i = 0; i < 240 && (at < 0 || i < at + 45) && m.phase === 'play'; i++) {
    m.users[0].player = me; m.users[1].player = o; const b = m.ball, d = Math.hypot(b.x - me.x, b.z - me.z), dx = b.x + b.vx * 0.25 - me.x, dz = b.z + b.vz * 0.25 - me.z, l = Math.hypot(dx, dz) || 1;
    const a = Object.assign(emptyInput(), { x: dx / l, z: dz / l, sprint: d > 1.5 }); if (press && at < 0 && i > 45 && d < (btn === 'lob' ? 2.6 : 1.5)) { a.pressed[btn] = true; at = i; }
    m.step([a, Object.assign(emptyInput(), { x: -1, z: Math.sin(i / 40 + seed) * 0.35 })]);
    if (me.state === 'tackle' || me.state === 'slide') acted = true;
    for (const e of m.drain()) if (e.type === 'won' && e.p === me) out = e.kind; else if (e.type === 'foul') out = 'foul';
    if (out !== 'nothing') break;
  }
  return { out, acted, state: me.state };
}

test('Circle is a standing tackle and Square a slide: from the front they win it, from behind they are a risk', () => {
  const N = 40, count = (btn, from) => { const c = { won: 0, foul: 0 }; for (let s = 1; s <= N; s++) { const r = challenge(btn, from, s); if (r.out === 'foul') c.foul++; else if (r.out !== 'nothing') c.won++; } return c; };
  const a = count('shoot', 'front'), b = count('shoot', 'back'), c = count('lob', 'front'), d = count('lob', 'back');
  console.log(`Circle: front ${a.won}/${N} won, behind ${b.won} won ${b.foul} fouls. Square: front ${c.won} won, behind ${d.won} won ${d.foul} fouls`);
  assert.ok(a.won > N * 0.75 && a.foul < 3 && b.won < N * 0.5 && c.won > N * 0.6 && d.foul > d.won);
});

test('your man never tackles unless you press', () => {
  for (let s = 1; s <= 30; s++) assert.equal(challenge('shoot', 'front', s, false).acted, false);
});

test('in a real match, with defenders about, the man a through ball is for runs on to it', () => {
  const speeds = []; let ours = 0, all = 0;
  for (let s = 1; s <= 6; s++) {
    const m = new Match({ humans: [0], seed: s * 7, difficulty: 'normal', halfSeconds: 120 }); let hold = 0, cool = 0, k = null;
    for (let n = 0; m.phase !== 'full' && n < 30000; n++) {
      if (m.phase === 'half') m.startSecondHalf();
      const a = emptyInput(), o = m.owner, dir = m.teams[0].dir, id = m.kickId; cool--;
      if (o && o === m.users[0].player && m.phase === 'play' && o.role !== 'GK') {
        a.x = dir; a.z = -o.z / 60;
        if (hold > 0) { hold--; a.held.through = hold > 0; if (!hold) a.released.through = true; } else if (cool <= 0 && o.x * dir > -25) { a.pressed.through = a.held.through = true; hold = 10; cool = 60; }
      } else if (m.phase === 'restart') { a.x = dir; a.held.pass = n % 30 < 6; a.pressed.pass = n % 30 === 0; a.released.pass = n % 30 === 6; }
      m.step([a]);
      if (m.kickId !== id && m.leadTo && m.receiver?.team === 0) k = { t: m.time, q: m.receiver, L: { ...m.leadTo } };
      if (k && !k.done && m.time - k.t > 0.48 && m.leadTo) { const dx = k.L.x - k.q.x, dz = k.L.z - k.q.z; speeds.push((k.q.vx * dx + k.q.vz * dz) / (Math.hypot(dx, dz) || 1)); k.done = true; }
      if (k && (m.owner || m.phase !== 'play')) { all++; if (m.owner?.team === 0) ours++; k = null; }
    }
  }
  speeds.sort((x, y) => x - y); const slow = speeds[Math.floor(speeds.length * 0.25)];
  console.log(`through balls in a match: ${all}, ours ${Math.round((ours / all) * 100)}%, three in four runners doing at least ${slow.toFixed(1)} m/s half a second after the kick`);
  assert.ok(all > 40 && slow > 6 && ours / all > 0.58);
});

/** A high ball dropping into the user's box, with defenders and attackers about. */
function cross(s) {
  const m = new Match({ humans: [0], seed: s * 13, difficulty: 'normal', halfSeconds: 600 }), d = m.teams[0].dir, r = m.rng, of = (t, role) => m.teams[t].players.filter((p) => p.role === role);
  m.phase = 'play'; m.phaseT = 5; m.restart = null; if (m.owner) m.release(m.owner);
  of(0, 'DF').forEach((p, i) => Object.assign(p, { x: (-40 + r() * 3) * d, z: -9 + i * 6, vx: 0, vz: 0 })); of(0, 'MF').forEach((p, i) => Object.assign(p, { x: (-32 + r() * 5) * d, z: -12 + i * 8, vx: 0, vz: 0 }));
  const A = [...of(1, 'MF'), ...of(1, 'FW')]; A.forEach((p, i) => Object.assign(p, { x: (-38 + r() * 6) * d, z: -12 + i * 5 + r() * 3, vx: 0, vz: 0 }));
  Object.assign(m.ball, { x: -36 * d, z: -17 + r() * 4, y: 1.4, vx: (r() - 0.5) * 4 - 2 * d, vz: 8 + r() * 5, vy: 8.5 }); Object.assign(m, { poss: 1, lastTouch: A[0], lastKicker: A[0], kickTime: m.time, receiver: null, owner: null }); m.users[0].player = of(0, 'MF')[0];
  return m;
}

test('hammering L1 under a cross does not throw you back and forth between two men', () => {
  let back = 0, sw = 0; const N = 30;
  for (let s = 1; s <= N; s++) {
    const m = cross(s); let prev = m.users[0].player; const seen = [prev];
    for (let k = 0; k < 150 && !m.owner && m.phase === 'play'; k++) { const a = emptyInput(); a.pressed.l1 = k % 13 === 6; m.step([a]); const u = m.users[0].player; if (u !== prev) { sw++; if (seen.slice(-3).includes(u)) back++; seen.push(u); prev = u; } }
  }
  console.log(`L1 hammered 4 times a second under a cross: ${(sw / N).toFixed(1)} switches, ${(back / N).toFixed(1)} of them straight back`);
  assert.ok(back / N < 1.6);
});

test('Circle under a high ball in your own box gets it away, and nobody tackles thin air', () => {
  let away = 0, ours = 0, silly = 0; const N = 40;
  for (let s = 1; s <= N; s++) {
    const m = cross(s), d = m.teams[0].dir;
    for (let k = 0; k < 240; k++) {
      const a = emptyInput(); a.pressed.l1 = k === 20; a.pressed.shoot = k === 40; a.held.shoot = k >= 40 && k < 48; a.released.shoot = k === 48; m.step([a]);
      if (/slide|tackle/.test(m.users[0].player.state)) { silly++; break; }
      if (m.ball.x * d > -22 || Math.abs(m.ball.z) > 24) { away++; break; } if (m.owner?.team === 0) { ours++; break; } if (m.phase !== 'play') break;
    }
  }
  console.log(`high ball in the box, Circle: cleared ${away}, under control ${ours}, tackled thin air ${silly} of ${N}`);
  assert.ok(silly <= 1 && away + ours > N * 0.6);
});
