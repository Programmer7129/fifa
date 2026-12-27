// Everything here is synthesised: no samples.
export class Sound {
  constructor() { this.ctx = null; this.level = 0; this.on = true; }
  start() {
    if (this.ctx) { this.ctx.resume(); return; }
    const C = window.AudioContext; if (!C) return;
    const c = this.ctx = new C(); this.out = c.createGain(); this.out.gain.value = 0.8; this.out.connect(c.destination);
    const n = this.noise = c.createBuffer(1, c.sampleRate * 4, c.sampleRate), d = n.getChannelData(0); let p = 0;
    for (let i = 0; i < d.length; i++) { p = p * 0.86 + (Math.random() * 2 - 1) * 0.14; d[i] = p * 3; }
    // crowd: a low murmur plus a brighter roar that opens up with excitement
    const layer = (f, q, g) => { const s = c.createBufferSource(); s.buffer = n; s.loop = true; s.playbackRate.value = 0.8 + Math.random() * 0.4; const b = c.createBiquadFilter(); b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q; const a = c.createGain(); a.gain.value = g; s.connect(b).connect(a).connect(this.out); s.start(0, Math.random() * 3); return a; };
    this.murmur = layer(420, 0.7, 0.12); this.roar = layer(950, 0.6, 0); this.cheer = layer(1900, 1.1, 0);
  }
  update(level, dt) {
    if (!this.ctx) return;
    this.level += (level - this.level) * Math.min(1, dt * (level > this.level ? 5 : 0.8));
    const w = 1 + Math.sin(performance.now() / 1300) * 0.12 + Math.sin(performance.now() / 370) * 0.05, t = this.ctx.currentTime, l = this.level * w;
    this.murmur.gain.setTargetAtTime(this.on ? 0.1 + l * 0.12 : 0, t, 0.08); this.roar.gain.setTargetAtTime(this.on ? l * l * 0.5 : 0, t, 0.08); this.cheer.gain.setTargetAtTime(this.on ? l * l * l * 0.3 : 0, t, 0.08);
  }
  env(node, g, a, d) { const c = this.ctx, v = c.createGain(), t = c.currentTime; v.gain.setValueAtTime(0.0001, t); v.gain.linearRampToValueAtTime(g, t + a); v.gain.exponentialRampToValueAtTime(0.0001, t + a + d); node.connect(v).connect(this.out); return t + a + d; }
  kick(p = 0.5) {
    if (!this.ctx || !this.on) return; const c = this.ctx, o = c.createOscillator(), t = c.currentTime;
    o.frequency.setValueAtTime(150 + p * 90, t); o.frequency.exponentialRampToValueAtTime(48, t + 0.09); const e = this.env(o, 0.2 + p * 0.55, 0.002, 0.11); o.start(); o.stop(e);
    const s = c.createBufferSource(), f = c.createBiquadFilter(); s.buffer = this.noise; f.type = 'highpass'; f.frequency.value = 1400; s.connect(f); const e2 = this.env(f, 0.1 + p * 0.35, 0.001, 0.035); s.start(0, Math.random() * 3); s.stop(e2);
  }
  /** A boot brushing the ball while dribbling, or the ball landing on turf. */
  tap(p = 0.2, low = false) {
    if (!this.ctx || !this.on) return; const c = this.ctx, o = c.createOscillator(), t = c.currentTime;
    o.frequency.setValueAtTime(low ? 110 : 190 + p * 80, t); o.frequency.exponentialRampToValueAtTime(low ? 50 : 80, t + 0.05); const e = this.env(o, 0.05 + p * 0.22, 0.002, low ? 0.09 : 0.05); o.start(); o.stop(e);
  }
  /** Ball into netting, or a sharp change of direction. */
  swish(g = 0.3, f0 = 2600, len = 0.28) {
    if (!this.ctx || !this.on) return; const c = this.ctx, s = c.createBufferSource(), f = c.createBiquadFilter(), t = c.currentTime;
    s.buffer = this.noise; f.type = 'bandpass'; f.Q.value = 0.8; f.frequency.setValueAtTime(f0, t); f.frequency.exponentialRampToValueAtTime(f0 * 0.4, t + len); s.connect(f); const e = this.env(f, g, 0.01, len); s.start(0, Math.random() * 3); s.stop(e);
  }
  post() { if (!this.ctx || !this.on) return; for (const f of [510, 1270, 2140]) { const o = this.ctx.createOscillator(); o.frequency.value = f; const e = this.env(o, 0.16, 0.001, 0.5); o.start(); o.stop(e); } }
  whistle(long, soft) {
    if (!this.ctx || !this.on) return; const c = this.ctx;
    (long ? [[0, 0.3], [0.42, 0.3], [0.84, 0.9]] : [[0, soft ? 0.14 : 0.35]]).forEach(([at, len]) => {
      const t = c.currentTime + at, g = c.createGain(), l = c.createOscillator(), lg = c.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(soft ? 0.03 : 0.06, t + 0.02); g.gain.setValueAtTime(soft ? 0.03 : 0.06, t + len); g.gain.linearRampToValueAtTime(0, t + len + 0.04); g.connect(this.out);
      l.frequency.value = 34; lg.gain.value = 110; l.connect(lg); l.start(t); l.stop(t + len + 0.05);
      for (const f of [2320, 2790]) { const o = c.createOscillator(); o.type = 'triangle'; o.frequency.value = f; lg.connect(o.frequency); o.connect(g); o.start(t); o.stop(t + len + 0.05); }
    });
  }
}
