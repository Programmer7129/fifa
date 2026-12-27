// Measures how football looks from positions alone, so that real matches and this game go through the same code.
// A section is { n, np, ball: Float32Array(n*3) [x, z, height], live: Uint8Array(n), pos: Float32Array(n*np*2), team, gk } at 25 frames a second.
const HZ = 25, hyp = Math.hypot;
export const pct = (v, ps) => { const a = v.filter(Number.isFinite).sort((x, y) => x - y); return a.length < 5 ? ps.map(() => null) : ps.map((p) => +a[Math.min(a.length - 1, Math.round((p / 100) * (a.length - 1)))].toFixed(2)); };

function kinematics(s) {
  const { n, np, ball, pos } = s, avg = (get, i, k) => { let q = 0, c = 0; for (let j = Math.max(0, i - k); j <= Math.min(n - 1, i + k); j++) { const v = get(j); if (Number.isFinite(v)) { q += v; c++; } } return c ? q / c : NaN; };
  const bs = new Float32Array(n), bx = new Float32Array(n), bz = new Float32Array(n), ps = new Float32Array(n * np);
  for (let i = 0; i < n; i++) { bx[i] = avg((j) => ball[j * 3], i, 1); bz[i] = avg((j) => ball[j * 3 + 1], i, 1); }
  for (let i = 1; i < n - 1; i++) bs[i] = hyp(bx[i + 1] - bx[i - 1], bz[i + 1] - bz[i - 1]) * HZ / 2;
  for (let q = 0; q < np; q++) { const X = new Float32Array(n), Z = new Float32Array(n); for (let i = 0; i < n; i++) { X[i] = avg((j) => pos[(j * np + q) * 2], i, 3); Z[i] = avg((j) => pos[(j * np + q) * 2 + 1], i, 3); } for (let i = 1; i < n - 1; i++) ps[i * np + q] = hyp(X[i + 1] - X[i - 1], Z[i + 1] - Z[i - 1]) * HZ / 2; }
  return { bs, ps };
}

/** Everything we compare, as raw samples. */
export function collect(sections) {
  const S = { gap: {}, every: {}, peak: {}, launch: {}, arrive: {}, run: [], runPass: [], runAtKick: [], runAtBall: [], ballAtRunner: [], runAngle: [], loser05: [], loser1: [], winner1: [], keeps: [], poke: [] };
  const put = (o, k, v) => (o[k] ||= []).push(v), band = (v) => (v < 1 ? null : v < 4 ? 'walk 1-4' : v < 5.5 ? 'jog 4-5.5' : v < 7 ? 'run 5.5-7' : 'sprint 7+');
  for (const s of sections) {
    const { n, np, ball, live, pos, team, gk } = s, { bs, ps } = kinematics(s);
    const D = (i, q) => { const d = hyp(pos[(i * np + q) * 2] - ball[i * 3], pos[(i * np + q) * 2 + 1] - ball[i * 3 + 1]); return Number.isFinite(d) ? d : 99; };
    // spells: one man controls the ball until someone else does
    const near = new Int16Array(n), nd = new Float32Array(n); for (let i = 0; i < n; i++) { nd[i] = 99; for (let q = 0; q < np; q++) { const d = D(i, q); if (d < nd[i]) { nd[i] = d; near[i] = q; } } }
    const spells = []; let c = null;
    for (let i = 0; i < n; i++) {
      if (!(nd[i] < 1.3 && ball[i * 3 + 2] < 0.6 && live[i] && Math.abs(bs[i] - ps[i * np + near[i]]) < 5)) continue;
      let ok = c && near[i] === c.p && i - c.e <= 50; if (ok) for (let j = c.e; j <= i; j++) if (nd[j] >= 6) { ok = false; break; }
      if (ok) c.e = i; else { if (c) spells.push(c); c = { a: i, e: i, p: near[i] }; }
    }
    if (c) spells.push(c);
    for (const { a, e, p } of spells) {
      if (gk[p] || e - a < 25) continue; let high = 0; for (let i = a; i <= e; i++) high = Math.max(high, ball[i * 3 + 2]);
      for (let i = a; i <= e; i++) { const b = band(ps[i * np + p]); if (b && ball[i * 3 + 2] < 0.4) put(S.gap, b, D(i, p)); }
      if (high > 0.5) continue; // touches: the ball suddenly speeds up next to him
      const acc = (i) => (bs[Math.min(n - 1, i + 1)] - bs[Math.max(0, i - 1)]) * HZ / 2, k = [];
      for (let i = a + 1; i < e; i++) { const A = acc(i); if (A <= 8 || D(i, p) > 1.6) continue; let top = true; for (let j = i - 3; j <= i + 3; j++) if (j !== i && acc(j) > A) top = false; if (top && i - (k.at(-1) ?? -9) > 2) k.push(i); }
      for (let q = 1; q < k.length; q++) { const u = k[q - 1], v = k[q]; if (v - u < 4 || v - u > 80) continue; let sp = 0, pk = 0; for (let i = u; i < v; i++) { sp += ps[i * np + p] / (v - u); pk = Math.max(pk, D(i, p)); } const b = band(sp); if (b) { put(S.every, b, (v - u) / HZ); put(S.peak, b, pk); } }
    }
    const T = spells.filter((q) => q.e - q.a >= 2), at = (i, q) => ps[Math.min(n - 1, Math.max(0, i)) * np + q];
    for (let q = 1; q < T.length; q++) {
      const s1 = T[q - 1], s2 = T[q], a = s1.e, e = s2.a, p = s1.p, r = s2.p; if (p === r) continue;
      let ok = true, top = 0; for (let i = a; i < e; i++) { ok &&= !!live[i]; top = Math.max(top, ball[i * 3 + 2]); } if (!ok) continue;
      if (team[p] === team[r]) {
        const X = ball[e * 3] - ball[a * 3], Z = ball[e * 3 + 1] - ball[a * 3 + 1], L = hyp(X, Z); if (L < 5 || e - a <= 8 || e - a >= 150) continue;
        let v0 = 0, v1 = 0; for (let i = a; i < a + 8; i++) v0 = Math.max(v0, bs[i]); for (let i = e - 4; i < e; i++) v1 += bs[i] / 4;
        const b = L < 10 ? '5-10 m' : L < 15 ? '10-15 m' : L < 20 ? '15-20 m' : L < 28 ? '20-28 m' : null; if (b && top < 0.8) { put(S.launch, b, v0); put(S.arrive, b, v1); }
        const rx = pos[(e * np + r) * 2] - pos[(a * np + r) * 2], rz = pos[(e * np + r) * 2 + 1] - pos[(a * np + r) * 2 + 1], run = hyp(rx, rz);
        if (run > 7 && at(e, r) > 4.8 && L > 10) { S.run.push(run); S.runPass.push(L); S.runAtKick.push(at(a, r)); S.runAtBall.push(at(e, r)); S.ballAtRunner.push(v1); S.runAngle.push((Math.acos(Math.max(-1, Math.min(1, (X * rx + Z * rz) / (L * run)))) * 180) / Math.PI); }
      } else if (e - a <= 25 && s1.e - s1.a >= 20 && !gk[p] && !gk[r] && e + 50 < n) {
        S.loser05.push(D(e + 12, p)); S.loser1.push(D(e + 25, p)); S.winner1.push(D(e + 25, r)); S.keeps.push((s2.e - s2.a) / HZ); S.poke.push(hyp(ball[(e + 12) * 3] - ball[a * 3], ball[(e + 12) * 3 + 1] - ball[a * 3 + 1]));
      }
    }
  }
  return S;
}

export function summarise(S) {
  const out = {}, q = [25, 50, 75, 90], names = { gap: 'Ball from the man, m', every: 'Time between touches, s', peak: 'Furthest between touches, m', launch: 'Ground pass leaves at, m/s', arrive: 'Ground pass arrives at, m/s' };
  for (const k in names) for (const b of ['walk 1-4', 'jog 4-5.5', 'run 5.5-7', 'sprint 7+', '5-10 m', '10-15 m', '15-20 m', '20-28 m']) if (S[k][b]) out[`${names[k]} (${b})`] = [...pct(S[k][b], q), S[k][b].length];
  const flat = { runPass: 'Pass on to a run: length, m', run: 'Pass on to a run: he covers, m', runAtKick: 'Pass on to a run: his speed as it is hit, m/s', runAtBall: 'Pass on to a run: his speed at the ball, m/s', ballAtRunner: 'Pass on to a run: ball speed at him, m/s', runAngle: 'Pass on to a run: angle to the pass, degrees', loser05: 'Dispossessed: he is this far off after 0.5 s, m', loser1: 'Dispossessed: he is this far off after 1 s, m', winner1: 'Won it: winner to ball after 1 s, m', poke: 'Won it: ball moved in 0.5 s, m' };
  for (const k in flat) out[flat[k]] = [...pct(S[k], q), S[k].length];
  return out;
}
