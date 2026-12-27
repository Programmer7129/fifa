// Shows one player for a chosen move, or renders a contact sheet:
//   /tools/figure-viewer.html?sheet=run,shot,slide&cam=side&n=12&w=150&h=200&who=7
import '@fontsource-variable/archivo/standard.css';
import * as THREE from 'three';
import { Figure, loadRig, KEEPER_KITS } from '../src/render/figure.js';
import { strideLength } from '../src/sim/gait.js';
import { TEAMS } from '../src/sim/teams.js';

const DT = 1 / 60, Q = new URLSearchParams(location.search), TAU = Math.PI * 2;
const mix = (t, a, b) => Math.min(1, Math.max(0, (t - a) / (b - a)));

// Each move: length in seconds, set(p, m, t, v) before every tick. v is the chosen speed.
const go = (p, v, d = 0) => { p.vx = Math.cos(d) * v; p.vz = Math.sin(d) * v; };
const kick = (type, contact, v0) => ({ len: contact + 1.0, set(p, m, t, v) { go(p, (v0 ?? v) * (t > contact + 0.35 && v0 ? 1 - mix(t, contact + 0.35, contact + 0.8) : 1)); const k = t - 0.35; p.kick = k >= 0 && k < contact + 0.45 ? { type, t: k, contact, foot: Q.get('foot') || 'R' } : null; } });
export const MOVES = {
  still: { len: 2.5, set(p) { go(p, 0); } },
  walk: { len: 0.95, set(p) { go(p, 1.6); } }, jog: { len: 0.68, set(p) { go(p, 4.6); } }, run: { len: 0.6, set(p) { go(p, 6.5); } }, sprint: { len: 0.5, set(p) { go(p, 9); } },
  speed: { len: 1, set(p, m, t, v) { go(p, v); } },
  start: { len: 1.6, set(p, m, t) { const v = 8.5 * (1 - Math.exp(-t * 2.2)); p.ax = t < 0.02 ? 0 : (8.5 - v) * 2.2; go(p, v); } },
  brake: { len: 1.5, set(p, m, t) { const v = Math.max(0, 8 - Math.max(0, t - 0.3) * 11); p.ax = t > 0.3 && v > 0 ? -11 : 0; go(p, v); } },
  turn: { len: 1.8, set(p, m, t) { const d = 2.6 * mix(t, 0.3, 1.2), w = t > 0.3 && t < 1.2 ? 2.6 / 0.9 : 0; p.dir = d; go(p, 6, d); p.ax = -Math.sin(d) * 6 * w; p.az = Math.cos(d) * 6 * w; } },
  pivot: { len: 1.6, set(p, m, t) { go(p, 0); p.dir = 2.8 * mix(t, 0.2, 1.0); } },
  back: { len: 1.0, set(p) { go(p, -2.8); } }, left: { len: 1.0, set(p) { go(p, 2.8, -Math.PI / 2); p.jockey = true; } }, right: { len: 1.0, set(p) { go(p, 2.8, Math.PI / 2); p.jockey = true; } }, diagonal: { len: 1.0, set(p) { go(p, 5, 0.9); } },
  jockey: { len: 1.2, set(p) { go(p, 0); p.jockey = true; } }, shield: { len: 1.2, set(p) { go(p, 1.2); p.shield = true; } }, close: { len: 0.8, set(p) { go(p, 3.2); p.close = true; } },
  pass: kick('pass', 0.08), passStill: kick('pass', 0.08, 0.01), shot: kick('shot', 0.17), shotStill: kick('shot', 0.17, 2.5), finesse: kick('finesse', 0.16), lob: kick('lob', 0.15), header: kick('header', 0.18, 3), trap: kick('trap', 0.08), trapStill: kick('trap', 0.08, 0.01), touch: kick('touch', 0.06), punt: kick('punt', 0.2, 1.5),
  throwin: { len: 1.6, set(p, m, t) { go(p, 0); m.phase = t < 0.7 ? 'restart' : 'play'; m.restart = { type: 'throwin' }; p.hands = t < 0.7; const k = t - 0.7; p.kick = k >= 0 && k < 0.6 ? { type: 'throwin', t: k, contact: 0.15, foot: 'R' } : null; } },
  hold: { len: 1.2, set(p, m, t) { go(p, t < 0.6 ? 0 : 2); p.hands = true; } }, gkThrow: { len: 1.4, set(p, m, t) { go(p, 0); p.hands = t < 0.4; const k = t - 0.4; p.kick = k >= 0 && k < 0.7 ? { type: 'throw', t: k, contact: 0.25, foot: 'R' } : null; } },
  gkReady: { len: 1.2, gk: true, set(p) { go(p, 0); } }, gkSide: { len: 1.0, gk: true, set(p) { go(p, 2.4, Math.PI / 2); } },
  ...Object.fromEntries([['diveR', 1, 0], ['diveL', -1, 0], ['diveHigh', 1, 1]].map(([n, side, high]) => [n, { len: 2.1, gk: true, set(p, m, t) { const e = t - 0.15; if (e < 0) { p.state = 'run'; go(p, 0); } else if (e < 0.75) { p.state = 'dive'; p.dur = 0.75; p.t = 0.75 - e; p.dive = { side, high }; go(p, e < 0.5 ? 3.6 : 1, side * Math.PI / 2); } else if (e < 1.85) { p.state = 'down'; p.downFrom = 'dive'; p.dur = 1.1; p.t = 1.85 - e; go(p, 0); } else p.state = 'run'; } }])),
  trip: { len: 1.3, set(p, m, t) { const e = t - 0.3; if (e < 0) go(p, 7); else if (e < 0.5) { p.state = 'down'; p.downFrom = 'fall'; p.dur = 0.5; p.t = 0.5 - e; go(p, Math.max(1, 7 - e * 13)); } else { p.state = 'run'; go(p, 3); } } },
  aerial: { len: 1.6, set(p, m, t) { go(p, 2.5); const e = t - 0.6, hitT = 0; m.free = true; m.ball.y = 2.15 - e * 1.5 - 4.9 * e * e; m.ball.vy = -1.5 - 9.8 * e; m.ball.vx = -8; m.ball.vz = 0; if (e < 0) { m.ball.x = p.x + 0.2 - 10.5 * e; m.ball.z = p.z; } p.kick = e >= hitT && e < 0.45 ? { type: 'header', t: 0.06 + e, contact: 0.06, foot: 'R' } : null; p.queued = true; if (e > 0) { m.ball.x = p.x + 0.3 + 9 * e; m.ball.y = 1.9; } } },
  slide: { len: 2.2, set(p, m, t) { const e = t - 0.3; if (e < 0) go(p, 7); else if (e < 0.6) { p.state = 'slide'; p.dur = 0.6; p.t = 0.6 - e; go(p, 7 - e * 8); } else if (e < 1.35) { p.state = 'down'; p.downFrom = 'slide'; p.dur = 0.75; p.t = 1.35 - e; go(p, Math.max(0, 2.2 - (e - 0.6) * 6)); } else { p.state = 'run'; go(p, 3); } } },
  fall: { len: 2.4, set(p, m, t) { const e = t - 0.3; if (e < 0) go(p, 7); else if (e < 1.6) { p.state = 'down'; p.downFrom = 'fall'; p.dur = 1.6; p.t = 1.6 - e; go(p, Math.max(0, 5 - e * 7)); } else { p.state = 'run'; go(p, 2); } } },
  tackle: { len: 1.0, set(p, m, t) { const e = t - 0.25; if (e < 0) go(p, 4); else if (e < 0.45) { p.state = 'tackle'; p.dur = 0.45; p.t = 0.45 - e; go(p, 3); } else { p.state = 'run'; go(p, 3); } } },
  stumble: { len: 1.0, set(p, m, t) { const e = t - 0.25; if (e < 0) go(p, 4); else if (e < 0.5) { p.state = 'stumble'; p.dur = 0.5; p.t = 0.5 - e; go(p, 1.5); } else { p.state = 'run'; go(p, 3); } } },
  ...Object.fromEntries(['stepover', 'roll', 'dragback', 'cut', 'knock'].map((n) => [n, { len: 0.9, set(p, m, t) { go(p, 3); const e = t - 0.2; p.skill = e >= 0 && e < 0.45 ? { type: n, t: e, dur: 0.45, side: Q.get('foot') === 'L' ? 1 : -1 } : null; } }])),
  celebrate: { len: 1.6, set(p, m, t) { go(p, 5); m.phase = 'goal'; m.goalTeam = p.team; m.scorer = p; m.phaseT = t + 0.3; } }, cheer: { len: 1.6, set(p, m, t) { go(p, 0); m.phase = 'goal'; m.goalTeam = p.team; m.phaseT = t + 0.3; } }, dejected: { len: 1.6, set(p, m, t) { go(p, 0); m.phase = 'goal'; m.goalTeam = 1 - p.team; m.phaseT = t + 1; } },
};

export function makePlayer(who = 7, gk = false) {
  const team = who > 10 ? 1 : 0, t = TEAMS[Q.has('team') ? +Q.get('team') : team], i = gk ? 0 : who % 11 || 0, role = i === 0 ? 'GK' : ['', 'LB', 'CB', 'CB', 'RB', 'CM', 'DM', 'CM', 'LW', 'ST', 'RW'][i];
  return [{ id: who, team, num: i + 1, name: t.names[i], role, pos: role, x: 0, z: 0, dir: 0, vx: 0, vz: 0, phase: 0, state: 'run', t: 0, dur: 0 }, role === 'GK' ? KEEPER_KITS[team] : t.kit];
}
/** A player plus just enough of a match to drive a Figure through one move. */
export class Actor {
  constructor(move, { who = 7, speed = 6.5, phase = 0 } = {}) {
    this.move = MOVES[move]; this.speed = speed; const [p, kit] = makePlayer(who, this.move.gk); this.p = p; p.phase = phase; this.m = { phase: 'play', ball: { x: 6, y: 0.11, z: 0.5 }, restart: null }; this.fig = new Figure(p, kit); this.t = 0; this.acc = 0; this.clock = 0;
    this.tick();
  }
  tick() {
    const { p, m } = this; p.px = p.x; p.pz = p.z; p.pdir = p.dir; p.pphase = p.phase; const ovx = p.vx, ovz = p.vz; p.ax = p.az = 0; this.move.set(p, m, this.t, this.speed); if (this.t === 0) { p.pdir = p.dir; }
    p.x += p.vx * DT; p.z += p.vz * DT; const v = Math.hypot(p.vx, p.vz); p.phase = (p.phase + (v * DT) / (strideLength(v) * (p.close ? 0.72 : 1))) % 1; const k = p.kick, held = p.hands, c = Math.cos(p.dir), s = Math.sin(p.dir);
    if (m.free) { /* the move drives the ball */ } else if (held) { const over = m.phase === 'restart', f = over ? 0.1 : 0.38; Object.assign(m.ball, { x: p.x + c * f, y: over ? 2.02 : 1.12, z: p.z + s * f }); } else if (p.state === 'dive') Object.assign(m.ball, { x: p.x + 0.2, y: 0.3 + p.dive.high * 1.9, z: p.z + p.dive.side * 1.1 }); else if (!k || k.t < k.contact) Object.assign(m.ball, { x: p.x + c * 0.75 - s * 0.1, y: 0.11, z: p.z + s * 0.75 + c * 0.1 }); else { m.ball.x += c * 0.3; m.ball.z += s * 0.3; }
    if (Q.has('ballz')) { m.ball.x = p.x + (+Q.get('ballx') || 0); m.ball.z = p.z + +Q.get('ballz'); } m.ball.px = m.ball.pz = undefined; this.t += DT;
  }
  /** Advance to time t as the game would: 60 Hz ticks, drawn at `hz`. */
  advance(dt) { this.acc += dt; while (this.acc >= DT) { this.tick(); this.acc -= DT; } this.clock += dt; this.fig.update(this.m, this.p, this.acc / DT, dt, this.clock); }
  restart() { const p = this.p; Object.assign(p, { x: 0, z: 0, px: 0, pz: 0, dir: 0, pdir: 0, state: 'run', kick: null, skill: null, hands: false, dive: null }); this.m.phase = 'play'; this.t = 0; }
}

function stage(canvas) {
  const r = new THREE.WebGLRenderer({ canvas, antialias: true, preserveDrawingBuffer: true }); r.setPixelRatio(Q.has('sheet') ? 1 : devicePixelRatio); r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap; r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.25;
  const s = new THREE.Scene(); s.background = new THREE.Color('#4f7d45'); s.add(new THREE.HemisphereLight('#b9cbe8', '#33502c', 1.25)); const key = new THREE.DirectionalLight('#fff1d2', 3.1); key.castShadow = true; key.shadow.mapSize.setScalar(1024); Object.assign(key.shadow.camera, { left: -4, right: 4, top: 4, bottom: -4, near: 1, far: 120 }); key.shadow.bias = -0.0006; key.shadow.normalBias = 0.03; const rim = new THREE.DirectionalLight('#ff9a62', 0.9); rim.position.set(-60, 25, -40); s.add(key, key.target, rim);
  const g = document.createElement('canvas'); g.width = g.height = 64; const x = g.getContext('2d'); x.fillStyle = '#4c8a3f'; x.fillRect(0, 0, 64, 64); x.fillStyle = '#458039'; x.fillRect(0, 0, 32, 32); x.fillRect(32, 32, 32, 32); const t = new THREE.CanvasTexture(g); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(200, 200); t.anisotropy = 8;
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), new THREE.MeshStandardMaterial({ map: t, roughness: 1 })); grass.rotation.x = -Math.PI / 2; grass.receiveShadow = true; s.add(grass);
  const ball = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 14), new THREE.MeshStandardMaterial({ color: '#fbf8ee', roughness: 0.4 })); ball.castShadow = true; s.add(ball); return { r, s, key, ball };
}
function aim(cam, name, x, z, w, h, yaw = 0) {
  cam.clearViewOffset(); const at = { side: [0, 1.15, 9], front: [9, 1.15, 0], back: [-9, 1.6, 0], close: [3.0, 1.6, 3.2], quarter: [6, 2.6, 6.6], rear: [-3.4, 1.7, 1.2], face: [3.4, 1.7, 1.0] }[name];
  if (name === 'game') { cam.fov = 27; cam.position.set(x, 20, z + 45); cam.lookAt(x, 0.8, z); cam.setViewOffset(1920, 1080, 960 - w / 2, 540 - h / 2, w, h); cam.aspect = 1920 / 1080; } else { cam.fov = name === 'close' || name === 'rear' || name === 'face' ? 30 : 15; cam.position.set(x + at[0], at[1], z + at[2]); cam.lookAt(x, 0.92, z); cam.aspect = w / h; }
  cam.updateProjectionMatrix();
}
const light = (st, x, z) => { st.key.target.position.set(x, 0, z); st.key.position.set(x + 22, 58, z + 26); };

async function sheet() {
  const names = Q.get('sheet').split(','), n = +Q.get('n') || 12, w = +Q.get('w') || 150, h = +Q.get('h') || 200, cams = (Q.get('cam') || 'side').split(','), rows = names.flatMap((a) => cams.map((c) => [a, c])), cv = document.querySelector('#c'), st = stage(cv); st.r.setSize(w * n, h * rows.length); st.r.setScissorTest(true); const cam = new THREE.PerspectiveCamera(15, 1, 0.1, 300);
  const out = document.createElement('canvas'); out.width = w * n; out.height = h * rows.length; 
  names.forEach((name, i) => {
    const a = new Actor(name, { who: +(Q.get('who') ?? 7), speed: +(Q.get('speed') ?? 6.5), phase: +(Q.get('phase') ?? 0) }); st.s.add(a.fig.mesh); const len = +Q.get('len') || a.move.len, t0 = +Q.get('t0') || 0; let k = 0, t = 0; a.advance(0);
    for (let f = 0; f < 30 && !t0 && ['walk', 'jog', 'run', 'sprint', 'back', 'left', 'right', 'diagonal', 'speed', 'close'].includes(name); f++) a.advance(1 / 60); t = 0;
    while (k < n) {
      if (t + 1e-6 >= t0 + (k / n) * len) { st.ball.position.set(a.m.ball.x, a.m.ball.y, a.m.ball.z); light(st, a.fig.x, a.fig.z); cams.forEach((c, j) => { const y = h * (rows.length - 1 - (i * cams.length + j)); st.r.setViewport(k * w, y, w, h); st.r.setScissor(k * w, y, w, h); aim(cam, c, a.fig.x, a.fig.z, w, h); st.r.render(st.s, cam); }); k++; continue; }
      a.advance(1 / 120); t += 1 / 120;
    }
    st.s.remove(a.fig.mesh);
  });
  const lab = document.createElement('div'); lab.style.cssText = 'position:absolute;left:0;top:0;font:11px sans-serif;color:#fff;text-shadow:0 1px 2px #000'; rows.forEach(([a, c], i) => { const d = document.createElement('div'); d.style.cssText = `position:absolute;left:4px;top:${i * h + 3}px;white-space:nowrap`; d.textContent = `${a} · ${c}`; lab.append(d); }); document.body.append(lab); document.querySelector('#ui').hidden = true; document.querySelector('#ui').style.display = 'none'; document.title = 'done';
}

function live() {
  const ui = document.querySelector('#ui'), st = stage(document.querySelector('#c')), cam = new THREE.PerspectiveCamera(15, 1, 0.1, 300); ui.act.append(...Object.keys(MOVES).map((k) => new Option(k))); ui.act.value = Q.get('act') || 'speed'; let a, last = performance.now();
  const make = () => { if (a) { st.s.remove(a.fig.mesh); a.fig.dispose(); } a = new Actor(ui.act.value, { who: +ui.who.value, speed: +ui.speed.value }); st.s.add(a.fig.mesh); }; ui.act.onchange = ui.who.onchange = make; ui.speed.oninput = () => { a.speed = +ui.speed.value; }; make();
  const loop = (now) => {
    requestAnimationFrame(loop); const dt = Math.min(0.05, (now - last) / 1000) * (ui.run.checked ? +ui.rate.value : 0); last = now; if (dt) { if (a.t > a.move.len * (a.move.len < 1.2 && !a.move.set.toString().includes('state') && !a.move.set.toString().includes('kick') ? 50 : 1)) a.restart(); a.advance(dt); } document.querySelector('#sp').textContent = (+ui.speed.value).toFixed(1) + ' m/s';
    const w = innerWidth, h = innerHeight; st.r.setSize(w, h); light(st, a.fig.x, a.fig.z); st.ball.position.set(a.m.ball.x, a.m.ball.y, a.m.ball.z); aim(cam, ui.cam.value, a.fig.x, a.fig.z, w, h); if (ui.cam.value === 'game') cam.clearViewOffset(); cam.aspect = w / h; cam.updateProjectionMatrix(); st.r.render(st.s, cam);
  }; requestAnimationFrame(loop);
}

/** Foot slide in the running game loop: horizontal speed of whatever part of a boot is on the ground. */
export async function measure() {
  const { P, R } = await import('../src/render/rig/pose.js'), { rig, J } = await import('../src/render/rig/load.js'), out = {};
  const run = (name, opt, secs, skip = 0.5) => {
    const a = new Actor(name, opt), sz = a.fig.size, prev = [null, null]; let sum = 0, max = 0, cnt = 0, low = 0, all = 0; const all95 = []; a.advance(0);
    for (let t = 0; t < secs; t += 1 / 120) {
      a.advance(1 / 120); if (t < skip) continue; const c = Math.cos(a.fig.dir), s = Math.sin(a.fig.dir);
      ['L', 'R'].forEach((k, i) => {
        const f = J['Foot' + k], o = J['Toe' + k], ay = rig.rest[f * 3 + 1], ty = rig.rest[o * 3 + 1], pt = (j, x, y) => { const X = R[j * 4], Y = R[j * 4 + 1], Z = R[j * 4 + 2], W = R[j * 4 + 3], tx = 2 * -Z * y, tyy = 2 * Z * x, tz = 2 * (X * y - Y * x); return [P[j * 3] + x + W * tx + Y * tz - Z * tyy, P[j * 3 + 1] + y + W * tyy + Z * tx - X * tz, P[j * 3 + 2] + W * tz + X * tyy - Y * tx]; };
        const pts = [pt(f, -0.055, -ay), [P[o * 3], P[o * 3 + 1] - ty, P[o * 3 + 2]], pt(o, 0.075, -ty)].map(([x, y, z]) => [a.fig.x + (x * c - z * s) * sz, y * sz, a.fig.z + (x * s + z * c) * sz]); all++;
        const q = prev[i]; if (q) { let b = 0; for (let j = 1; j < 3; j++) if (pts[j][1] < pts[b][1]) b = j; low = Math.min(low, pts[b][1]); if (pts[b][1] < 0.006 && q[b][1] < 0.006) { const v = Math.hypot(pts[b][0] - q[b][0], pts[b][2] - q[b][2]) * 120; sum += v; cnt++; all95.push(v); max = Math.max(max, v); } } prev[i] = pts;
      });
    }
    all95.sort((x, y) => x - y); return { contact: +(cnt / all).toFixed(2), mean: +(sum / cnt).toFixed(3), p95: +(all95[Math.floor(all95.length * 0.95)] ?? 0).toFixed(3), max: +max.toFixed(2), lowest: +low.toFixed(3) };
  };
  for (const v of [0.8, 1.6, 3, 4.6, 5.5, 6.5, 8, 9]) out[v] = run('speed', { speed: v }, 4); for (const n of ['back', 'left', 'turn', 'start', 'brake', 'pivot', 'still']) out[n] = run(n, {}, MOVES[n].len > 1.1 ? MOVES[n].len : 3, 0.1); return out;
}
/** Milliseconds for one update of 22 players. */
export function bench(frames = 600) {
  const names = Object.keys(MOVES), acts = Array.from({ length: 22 }, (_, i) => new Actor(i < 16 ? 'speed' : names[(i * 5) % names.length], { who: i, speed: (i * 0.6) % 9 })); for (let f = 0; f < 200; f++) for (const a of acts) { if (a.t > a.move.len * 5) a.restart(); a.advance(1 / 120); } let ms = 0; const list = [];
  for (let f = 0; f < frames; f++) { for (const a of acts) { a.acc += 1 / 120; while (a.acc >= DT) { a.tick(); a.acc -= DT; } if (a.t > a.move.len * 5) a.restart(); a.clock += 1 / 120; } const t = performance.now(); for (const a of acts) a.fig.update(a.m, a.p, a.acc / DT, 1 / 120, a.clock); const e = performance.now() - t; ms += e; list.push(e); } list.sort((a, b) => a - b); return { mean: +(ms / frames).toFixed(3), median: +list[frames >> 1].toFixed(3), p99: +list[Math.floor(frames * 0.99)].toFixed(3) };
}

document.fonts?.load('800 40px "Archivo Variable"').finally(async () => { try { const t = performance.now(); await loadRig(); window.loadMs = performance.now() - t; Object.assign(window, { measure, bench, live22 }); if (Q.has('sheet')) await sheet(); else if (Q.has('test')) document.title = 'done'; else live(); } catch (e) { console.error(e.stack); document.title = 'fail'; } });

/** Play a real match with 22 figures and report the sharpest movements (pops), foot slide and cost. */
export async function live22(seconds = 60, seed = 5, hz = 120) {
  const { Match } = await import('../src/sim/match.js'), { P, R } = await import('../src/render/rig/pose.js'), { J } = await import('../src/render/rig/load.js'), { rig } = await import('../src/render/rig/load.js');
  const m = new Match({ humans: [], seed, teams: [TEAMS[0], TEAMS[1]], halfSeconds: 600 }), kits = m.players.map((p) => (p.role === 'GK' ? KEEPER_KITS[p.team] : TEAMS[p.team].kit)), figs = m.players.map((p, i) => new Figure(p, kits[i]));
  const watch = [J.Head, J.HandL, J.HandR, J.FootL, J.FootR, J.Hips], prev = figs.map(() => null), pops = [], slide = {}, kinds = {}; let acc = 0, ms = 0, n = 0, clock = 0; const dt = 1 / hz;
  for (let f = 0; f < seconds * hz; f++) {
    acc += dt; while (acc >= DT) { m.step([]); m.drain(); acc -= DT; } if (m.phase === 'half') m.startSecondHalf(); clock += dt; const t0 = performance.now();
    figs.forEach((g, i) => {
      const p = m.players[i]; g.update(m, p, acc / DT, dt, clock); const now = watch.map((j) => [P[j * 3], P[j * 3 + 1], P[j * 3 + 2]]), tag = p.state + (p.state === 'down' ? '-' + p.downFrom : '') + (g.kick.type ? '+' + g.kick.type : '') + (p.skill ? '+' + p.skill.type : '') + (p.hands ? '+hands' : ''), old = prev[i]; kinds[tag] = (kinds[tag] || 0) + 1;
      if (old && Math.hypot(g.x - old.x, g.z - old.z) < 0.5) {
        now.forEach((v, k) => { const d = Math.hypot(v[0] - old.now[k][0], v[1] - old.now[k][1], v[2] - old.now[k][2]) / dt; if (d > 22) pops.push({ t: +clock.toFixed(2), who: i, joint: ['head', 'handL', 'handR', 'footL', 'footR', 'hips'][k], speed: Math.round(d), tag, was: old.tag }); });
        for (const q of [0, 1]) { const a = q ? J.ToeR : J.ToeL, y = P[a * 3 + 1] - rig.rest[a * 3 + 1], c = Math.cos(g.dir), s = Math.sin(g.dir), X = g.x + (P[a * 3] * c - P[a * 3 + 2] * s) * g.size, Z = g.z + (P[a * 3] * s + P[a * 3 + 2] * c) * g.size, o = old.toe[q]; if (o && y < 0.008 && o[2] < 0.008) { const key = p.state === 'run' ? (Math.hypot(p.vx, p.vz) < 0.5 ? 'standing' : Math.hypot(p.vx, p.vz) < 3 ? 'walking' : Math.hypot(p.vx, p.vz) < 6 ? 'jogging' : 'sprinting') : p.state, e = (slide[key] ??= []); e.push(Math.hypot(X - o[0], Z - o[1]) / dt); } old.toe[q] = [X, Z, y]; }
        old.now = now; old.x = g.x; old.z = g.z; old.tag = tag;
      } else prev[i] = { now, x: g.x, z: g.z, tag, toe: [null, null] };
    }); ms += performance.now() - t0; n++;
  }
  const sum = {}; for (const p of pops) { const k = `${p.was} > ${p.tag} ${p.joint}`; (sum[k] ??= { n: 0, max: 0, at: p.t, who: p.who }).n++; if (p.speed > sum[k].max) Object.assign(sum[k], { max: p.speed, at: p.t, who: p.who }); }
  return { msPerFrame: +(ms / n).toFixed(3), pops: Object.entries(sum).sort((a, b) => b[1].max - a[1].max).slice(0, 28), slide: Object.fromEntries(Object.entries(slide).map(([k, v]) => { v.sort((a, b) => a - b); return [k, { mean: +(v.reduce((a, b) => a + b, 0) / v.length).toFixed(2), median: +v[v.length >> 1].toFixed(2), p90: +v[Math.floor(v.length * 0.9)].toFixed(2) }]; })), kinds, score: m.score };
}
