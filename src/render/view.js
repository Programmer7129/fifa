import * as THREE from 'three';
import { clamp, lerp, HALF_L } from '../sim/constants.js';
import { pickKits } from '../sim/teams.js';
import { Figure, KEEPER_KITS } from './figure.js';
import { buildStadium } from './stadium.js';

export const CAMERAS = [
  { id: 'broadcast', label: 'Broadcast', fov: 27, h: 20, back: 45, track: 0.42 },
  { id: 'close', label: 'Close', fov: 27, h: 13, back: 31, track: 0.8 },
  { id: 'high', label: 'Tactical', fov: 30, h: 36, back: 46, track: 0.35 },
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
    this.figures = []; this.look = new THREE.Vector3(); this.eye = new THREE.Vector3(0, 30, 70); this.hype = 0; this.shake = 0; this.mode = 0; this.v = new THREE.Vector3();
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
    m.scale.setScalar(1.4); m.castShadow = true; return m;
  }

  makeMarks() {
    const mk = (geo, color, op) => { const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: op, depthWrite: false, toneMapped: false })); this.scene.add(m); return m; };
    const ring = mk(new THREE.RingGeometry(0.52, 0.68, 40), '#ffe066', 0.95); ring.rotation.x = -Math.PI / 2;
    const cone = mk(new THREE.ConeGeometry(0.2, 0.34, 4), '#ffe066', 1); cone.rotation.x = Math.PI;
    const next = mk(new THREE.RingGeometry(0.5, 0.58, 32), '#ffffff', 0.5); next.rotation.x = -Math.PI / 2;
    const arrow = mk(new THREE.CircleGeometry(0.3, 3), '#ffe066', 0.9); arrow.rotation.x = -Math.PI / 2;
    return { ring, cone, next, arrow };
  }

  setMatch(m) {
    for (const f of this.figures) { this.scene.remove(f.mesh); f.dispose(); }
    const kits = pickKits(m.teams[0].def, m.teams[1].def); this.kits = kits;
    this.figures = m.players.map((p) => { const f = new Figure(p, p.role === 'GK' ? KEEPER_KITS[p.team] : kits[p.team]); this.scene.add(f.mesh); return f; });
    this.cut = true;
  }

  render(m, alpha, dt, time, { attract = false, aim = null } = {}) {
    const b = m.ball, bx = lerp(b.px ?? b.x, b.x, alpha), by = lerp(b.py ?? b.y, b.y, alpha), bz = lerp(b.pz ?? b.z, b.z, alpha);
    this.ball.position.set(bx, by * 1.0 + 0.044, bz);
    const sp = Math.hypot(b.vx, b.vz);
    if (sp > 0.05 && !m.owner?.hands) { this.v.set(b.vz / sp, 0, -b.vx / sp); this.ball.rotateOnWorldAxis(this.v, (sp * dt) / 0.15); }
    m.players.forEach((p, i) => this.figures[i].update(m, p, alpha, dt, time));

    const u = m.users[0], k = this.marks, on = u?.player && !attract && m.phase !== 'goal' && !u.player.off;
    k.ring.visible = k.cone.visible = !!on;
    if (on) {
      const p = u.player, x = lerp(p.px, p.x, alpha), z = lerp(p.pz, p.z, alpha);
      k.ring.position.set(x, 0.03, z); k.cone.position.set(x, 2.35 + Math.sin(time * 5) * 0.05, z); k.cone.rotation.y = time * 2;
    }
    k.arrow.visible = !!(on && aim);
    if (k.arrow.visible) { const a = Math.atan2(aim.z, aim.x); k.arrow.position.set(k.ring.position.x + Math.cos(a) * 1.15, 0.035, k.ring.position.z + Math.sin(a) * 1.15); k.arrow.rotation.z = -a; }
    k.next.visible = !!(on && u.next && u.next !== u.player);
    if (k.next.visible) k.next.position.set(u.next.x, 0.03, u.next.z);

    // camera
    const c = CAMERAS[this.mode], snap = this.cut; this.cut = false;
    let lx = clamp(bx + clamp(b.vx, -16, 16) * 0.22, -HALF_L + 9, HALF_L - 9), lz = clamp(bz, -26, 26);
    if (m.phase === 'goal' && m.phaseT > 1) { lx = m.scorer.x; lz = m.scorer.z; }
    let ex, ey, ez, fov = c.fov, rate = m.phase === 'goal' ? 2.2 : 4;
    if (attract) { const t = time * 0.05; ex = Math.sin(t) * 46; ey = 17; ez = 52; lx = lx * 0.5; lz = lz * 0.4 - 4; fov = 34; rate = 1; } else if (m.phase === 'goal' && m.phaseT > 1) { ex = lx * 0.8; ey = 6; ez = lz + (lz > 5 ? -1 : 1) * 20; fov = 30; if (lz > 5) { ex = lx * 0.45; } } else { ex = lx * 0.9; ey = c.h; ez = lz * c.track + c.back; if (lz > 0 && c.track > 0.5) ez += lz * 0.15; if (m.phase === 'restart' && bz > 24) { ez += 14; ey += 3; lz += 6; } }
    const f = snap ? 1 : 1 - Math.exp(-dt * rate);
    this.look.lerp(this.v.set(lx, 0.8, lz * (attract ? 1 : c.track + 0.2) - (attract ? 0 : 2)), f); this.eye.lerp(this.v.set(ex, ey, ez), f);
    if (Math.abs(this.camera.fov - fov) > 0.01) { this.camera.fov = snap ? fov : lerp(this.camera.fov, fov, f); this.camera.updateProjectionMatrix(); }
    this.shake *= Math.exp(-dt * 7);
    this.camera.position.copy(this.eye); this.camera.position.y += Math.sin(time * 60) * this.shake; this.camera.lookAt(this.look);
    const sx = Math.round(this.look.x), sz = Math.round(this.look.z);
    this.key.target.position.set(sx, 0, sz); this.key.position.set(sx + 22, 58, sz + 26);

    this.stadium.uniforms.uTime.value = time; this.stadium.uniforms.uHype.value = this.hype;
    this.renderer.render(this.scene, this.camera);
  }

  /** Screen position of a point above a player, for the name tag. */
  project(x, y, z) { this.v.set(x, y, z).project(this.camera); return { x: (this.v.x * 0.5 + 0.5) * innerWidth, y: (-this.v.y * 0.5 + 0.5) * innerHeight }; }
}
