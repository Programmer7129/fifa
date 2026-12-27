import * as THREE from 'three';
import { clamp, lerp, HALF_L, HALF_W } from '../sim/constants.js';
import { pickKits } from '../sim/teams.js';
import { TUNE } from '../sim/tune.js';
import { Figure, KEEPER_KITS } from './figure.js';
import { buildStadium } from './stadium.js';

export const CAMERAS = [
  { id: 'broadcast', label: 'Broadcast', fov: 27, h: 17, back: 39, track: 0.7 },
  { id: 'close', label: 'Close', fov: 28, h: 10.5, back: 24.5, track: 0.9 },
  { id: 'high', label: 'Wide', fov: 27, h: 24, back: 51, track: 0.56 },
];

export class View {
  constructor(canvas, { low = false } = {}) {
    const r = this.renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    r.setPixelRatio(low ? 1 : Math.min(devicePixelRatio, 2));
    r.shadowMap.enabled = true; r.shadowMap.type = THREE.PCFShadowMap;
    r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.25;
    this.scene = new THREE.Scene(); this.scene.fog = new THREE.Fog('#3d2a35', 130, 380);
    this.camera = new THREE.PerspectiveCamera(27, 1, 1, 900);
    this.scene.add(new THREE.HemisphereLight('#b9cbe8', '#33502c', 1.25));
    const key = this.key = new THREE.DirectionalLight('#fff1d2', 3.1);
    key.castShadow = true; key.shadow.mapSize.setScalar(low ? 1024 : 2048); key.shadow.bias = -0.0006; key.shadow.normalBias = 0.03;
    Object.assign(key.shadow.camera, { left: -42, right: 42, top: 34, bottom: -34, near: 10, far: 130 });
    const rim = new THREE.DirectionalLight('#ff9a62', 0.9); rim.position.set(-60, 25, -40);
    this.scene.add(key, key.target, rim);
    this.stadium = buildStadium(this.scene, low ? 0.4 : 1);
    this.ball = this.makeBall(); this.scene.add(this.ball);
    this.marks = this.makeMarks();
    this.figures = []; this.look = new THREE.Vector3(); this.aim = new THREE.Vector3(); this.tilt = 0; this.eye = new THREE.Vector3(0, 30, 70); this.hype = 0; this.shake = 0; this.mode = 0; this.v = new THREE.Vector3();
    this.resize(); addEventListener('resize', () => this.resize());
  }

  resize() { const w = innerWidth, h = innerHeight; this.renderer.setSize(w, h, false); this.camera.aspect = w / h; this.camera.updateProjectionMatrix(); }

  makeBall() {
    const geo = new THREE.IcosahedronGeometry(0.11, 14), n = geo.attributes.position, col = [], v = new THREE.Vector3();
    const ico = new THREE.IcosahedronGeometry(1, 0).attributes.position, pts = [];
    for (let i = 0; i < ico.count; i++) pts.push(new THREE.Vector3().fromBufferAttribute(ico, i).normalize());
    const white = new THREE.Color('#fbf8ee'), accent = new THREE.Color('#d8431f'), ink = new THREE.Color('#1d2b2a');
    for (let i = 0; i < n.count; i++) {
      v.fromBufferAttribute(n, i).normalize(); let d = -1; for (const p of pts) d = Math.max(d, v.dot(p));
      const c = d > 0.955 ? accent : d > 0.93 ? ink : white; col.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.4, emissive: '#ffffff', emissiveIntensity: 0.06 }));
    m.scale.setScalar(1.27); m.castShadow = true; return m;
  }

  makeMarks() {
    const mk = (geo, color, op) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, depthWrite: false, toneMapped: false })); this.scene.add(m); return m; };
    const ring = mk(new THREE.RingGeometry(0.52, 0.68, 40), '#ffe066', 0.95); ring.rotation.x = -Math.PI / 2;
    const cone = mk(new THREE.ConeGeometry(0.2, 0.34, 4), '#ffe066', 1); cone.rotation.x = Math.PI;
    const next = mk(new THREE.RingGeometry(0.5, 0.58, 32), '#ffffff', 0.5); next.rotation.x = -Math.PI / 2;
    const arrow = mk(new THREE.CircleGeometry(0.3, 3), '#ffe066', 0.9); arrow.rotation.x = -Math.PI / 2;
    const target = mk(new THREE.RingGeometry(0.62, 0.72, 40), '#ffffff', 0.85); target.rotation.x = -Math.PI / 2;
    // where a lofted or through ball will come down, or roll to
    const spot = mk(new THREE.RingGeometry(0.75, 0.92, 48), '#7fe3ff', 0.9); spot.rotation.x = -Math.PI / 2; spot.add(new THREE.Mesh(new THREE.CircleGeometry(0.16, 20), spot.material));
    // a short streak behind a ball that has been hit hard
    const N = this.trailN = 12, geo = new THREE.BufferGeometry(), idx = [];
    geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(N * 6), 3)); geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(N * 8), 4));
    for (let i = 0; i < N - 1; i++) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2);
    geo.setIndex(idx); this.trail = Array.from({ length: N }, () => new THREE.Vector3());
    const streak = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, depthWrite: false, side: THREE.DoubleSide, toneMapped: false })); streak.frustumCulled = false; this.scene.add(streak);
    return { ring, cone, next, arrow, target, spot, streak };
  }

  setMatch(m) {
    for (const f of this.figures) { this.scene.remove(f.mesh); f.dispose(); }
    const kits = pickKits(m.teams[0].def, m.teams[1].def); this.kits = kits;
    this.figures = m.players.map((p) => { const f = new Figure(p, p.role === 'GK' ? KEEPER_KITS[p.team] : kits[p.team]); this.scene.add(f.mesh); return f; });
    this.cut = true;
  }

  netHit(e) {
    const u = this.stadium.uniforms, side = Math.sign(e.x), back = Math.abs(e.x) > HALF_L + 1.5;
    u.uHit.value.set(e.x, e.y, e.z, clamp(e.power / 26, 0.15, 1) * 0.75); u.uHitT.value = 0;
    u.uHitDir.value.set(back ? side : side * 0.25, e.y > 2.2 ? 0.9 : 0, back ? 0 : Math.sign(e.z) * 0.9);
  }

  /** Lay the streak along where the ball has just been, always facing the camera. */
  drawTrail(speed, moved) {
    const T = this.trail, k = this.marks.streak, at = this.ball.position;
    if (moved > 4) for (const p of T) p.copy(at); // a cut, not a kick
    for (let i = T.length - 1; i > 0; i--) T[i].copy(T[i - 1]);
    T[0].copy(at);
    this.streakOn = lerp(this.streakOn || 0, clamp((speed - 17) / 9, 0, 1), 0.25); k.visible = this.streakOn > 0.02;
    if (!k.visible) return;
    const P = k.geometry.attributes.position, C = k.geometry.attributes.color, dir = new THREE.Vector3(), eye = new THREE.Vector3(), side = new THREE.Vector3();
    for (let i = 0; i < T.length; i++) {
      dir.subVectors(T[Math.max(0, i - 1)], T[Math.min(T.length - 1, i + 1)]); eye.subVectors(this.camera.position, T[i]); side.crossVectors(dir, eye);
      const f = 1 - i / (T.length - 1), w = 0.13 * f; if (side.lengthSq() > 1e-9) side.normalize().multiplyScalar(w);
      P.setXYZ(i * 2, T[i].x + side.x, T[i].y + side.y, T[i].z + side.z); P.setXYZ(i * 2 + 1, T[i].x - side.x, T[i].y - side.y, T[i].z - side.z);
      for (const j of [0, 1]) C.setXYZW(i * 2 + j, 1, 0.97, 0.88, 0.42 * f * f * this.streakOn);
    }
    P.needsUpdate = C.needsUpdate = true;
  }

  render(m, alpha, dt, time, { attract = false, aim = null } = {}) {
    const b = m.ball, bx = lerp(b.px ?? b.x, b.x, alpha), by = lerp(b.py ?? b.y, b.y, alpha), bz = lerp(b.pz ?? b.z, b.z, alpha);
    const moved = Math.hypot(this.ball.position.x - bx, this.ball.position.z - bz);
    this.ball.position.set(bx, by + 0.03, bz);
    const spin = Math.hypot(b.wx, b.wy, b.wz); // drawn a little slower than real, or it only shimmers
    if (spin > 0.3) this.ball.rotateOnWorldAxis(this.v.set(b.wx / spin, b.wy / spin, b.wz / spin), Math.min(spin * 0.75 * dt, 1.1));
    if (dt > 0) this.drawTrail(Math.hypot(b.vx, b.vy, b.vz), moved);
    this.stadium.uniforms.uHitT.value += dt;
    m.players.forEach((p, i) => this.figures[i].update(m, p, alpha, dt, time));

    const u = m.users[0], k = this.marks, on = u?.player && !attract && m.phase !== 'goal' && !u.player.off;
    k.ring.visible = k.cone.visible = !!on;
    if (on) {
      const p = u.player, x = lerp(p.px, p.x, alpha), z = lerp(p.pz, p.z, alpha);
      k.ring.position.set(x, 0.03, z); k.cone.position.set(x, 2.35 + Math.sin(time * 5) * 0.05, z); k.cone.rotation.y = time * 2;
    }
    // white ring: who a pass would go to right now. While a pass is on its way the receiver's own ring turns white: he is locked on.
    const t = on && u.target && !u.target.off ? u.target : null; k.target.visible = !!t;
    if (t) { k.target.position.set(lerp(t.px, t.x, alpha), 0.032, lerp(t.pz, t.z, alpha)); k.target.scale.setScalar(1 + Math.sin(time * 9) * 0.05); }
    k.ring.material.color.set(on && u.locked ? '#ffffff' : '#ffe066'); k.cone.material.color.copy(k.ring.material.color);
    k.arrow.visible = !!(on && aim && !u.locked);
    if (k.arrow.visible) { const a = Math.atan2(aim.z, aim.x); k.arrow.position.set(k.ring.position.x + Math.cos(a) * 1.15, 0.035, k.ring.position.z + Math.sin(a) * 1.15); k.arrow.rotation.z = -a; }
    k.next.visible = !!(on && u.next && u.next !== u.player);
    if (k.next.visible) k.next.position.set(u.next.x, 0.03, u.next.z);

    const s = !on ? null : u.spot || (!m.owner && m.phase === 'play' && m.receiver?.team === u.team ? m.land : null); k.spot.visible = !!s;
    if (s) { k.spot.position.set(s.x, 0.034, s.z); k.spot.scale.setScalar(u.spot ? 1 + Math.sin(time * 10) * 0.07 : 0.85); k.spot.material.opacity = u.spot ? 0.95 : 0.55; }

    // camera
    const c = CAMERAS[this.mode], snap = this.cut; this.cut = false;
    let lx = clamp(bx + clamp(b.vx, -14, 14) * 0.22, -HALF_L + 7, HALF_L - 7), lz = clamp(bz, -26, 26);
    if (on && u.spot) { lx = clamp(lx + clamp((u.spot.x - lx) * 0.4, -11, 11), -HALF_L + 7, HALF_L - 7); lz += clamp((u.spot.z - lz) * 0.25, -5, 5); } // lean towards where it is going
    if (m.phase === 'goal' && m.phaseT > 1) { lx = m.scorer.x; lz = m.scorer.z; }
    let ex, ey, ez, fov = c.fov, rate = m.phase === 'goal' ? 2.2 : 3.4;
    if (attract) { const t = time * 0.05; ex = Math.sin(t) * 46; ey = 17; ez = 52; lx = lx * 0.5; lz = lz * 0.4 - 4; fov = 34; rate = 1; } else if (m.phase === 'goal' && m.phaseT > 1) { ex = lx * 0.8; ey = 6; ez = lz + (lz > 5 ? -1 : 1) * 20; fov = 30; if (lz > 5) { ex = lx * 0.45; } } else { ex = lx * 0.9; ey = c.h * TUNE.camera; ez = lz * c.track + c.back * TUNE.camera; if (lz > 0 && c.track > 0.5) ez += lz * 0.15; if (m.phase === 'restart' && bz > 24) { ez += 14; ey += 3; lz += 6; } }
    const f = snap ? 1 : 1 - Math.exp(-dt * rate);
    this.look.lerp(this.v.set(lx, 0.8, lz * (attract ? 1 : c.track + 0.2) - (attract ? 0 : 2)), f); this.eye.lerp(this.v.set(ex, ey, ez), f);
    // Look down far enough that the pitch fills the picture (boards and a strip of crowd at the top, not a third of the
    // screen), and never so far that play on the near side drops behind the radar.
    const E = this.eye, T = this.look, half = (fov * Math.PI) / 360, run = Math.hypot(E.z - T.z, E.x - T.x) || 1, down = (y, z) => Math.atan2(E.y - y, Math.max(4, E.z - z));
    const now = Math.atan2(E.y - T.y, run), free = attract || (m.phase === 'goal' && m.phaseT > 1);
    const more = free ? 0 : Math.max(0, down(4.5, -HALF_W - 7) + half - now, down(0, clamp(bz, -HALF_W, HALF_W)) - half * 0.42 - now);
    this.tilt = lerp(this.tilt || 0, more, f); const k2 = (E.y - T.y) / Math.tan(now + this.tilt) / run;
    this.aim.set(lerp(E.x, T.x, k2), T.y, lerp(E.z, T.z, k2));
    if (Math.abs(this.camera.fov - fov) > 0.01) { this.camera.fov = snap ? fov : lerp(this.camera.fov, fov, f); this.camera.updateProjectionMatrix(); }
    this.shake *= Math.exp(-dt * 7);
    this.camera.position.copy(this.eye); this.camera.position.y += Math.sin(time * 60) * this.shake; this.camera.lookAt(this.aim);
    const sx = Math.round(this.look.x), sz = Math.round(this.look.z);
    this.key.target.position.set(sx, 0, sz); this.key.position.set(sx + 22, 58, sz + 26);

    this.stadium.uniforms.uTime.value = time; this.stadium.uniforms.uHype.value = this.hype;
    this.renderer.render(this.scene, this.camera);
  }

  /** Screen position of a point above a player, for the name tag. */
  project(x, y, z) { this.v.set(x, y, z).project(this.camera); return { x: (this.v.x * 0.5 + 0.5) * innerWidth, y: (-this.v.y * 0.5 + 0.5) * innerHeight }; }
}
