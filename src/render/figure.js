import * as THREE from 'three';
import { clamp, lerp } from '../sim/constants.js';

// Bind pose, facing +x, left = -z.
const HIP = 0.95, THIGH = 0.44, SHIN = 0.43, SHOULDER = 1.47, UPPER = 0.29;
const B = { hips: 0, chest: 1, head: 2, thL: 3, shL: 4, ftL: 5, thR: 6, shR: 7, ftR: 8, uaL: 9, faL: 10, uaR: 11, faR: 12 };
const JOINTS = [
  [-1, 0, HIP, 0], [0, 0, 1.12, 0], [1, 0, 1.55, 0],
  [0, 0, HIP - 0.03, -0.1], [3, 0, HIP - 0.03 - THIGH, -0.1], [4, 0, 0.08, -0.1],
  [0, 0, HIP - 0.03, 0.1], [6, 0, HIP - 0.03 - THIGH, 0.1], [7, 0, 0.08, 0.1],
  [1, 0, SHOULDER, -0.2], [9, 0, SHOULDER - UPPER, -0.2], [1, 0, SHOULDER, 0.2], [11, 0, SHOULDER - UPPER, 0.2],
];
const SKIN = ['#f1c9a5', '#e0ac7e', '#c98d5e', '#a56a41', '#7b4a2c', '#5a3420'];
const HAIR = ['#1a1412', '#2e1f17', '#5b3a1f', '#8a5a2b', '#c79a55', '#3a3a3d'];

class Builder {
  constructor() { this.pos = []; this.nor = []; this.uv = []; this.col = []; this.si = []; this.sw = []; this.idx = []; }
  vert(p, n, uv, c, bones) {
    this.pos.push(...p); this.nor.push(...n); this.uv.push(...uv); this.col.push(c.r, c.g, c.b);
    const [a, b = [0, 0]] = bones; this.si.push(a[0], b[0], 0, 0); this.sw.push(a[1], b[1], 0, 0);
    return this.pos.length / 3 - 1;
  }
  /** rings: [y, rx, rz, color, bones, xOffset]. Consecutive rings with different colours get a hard edge. */
  loft(cx, cz, rings, seg, wrap = null) {
    const row = (r, c) => {
      const out = [];
      for (let i = 0; i <= seg; i++) {
        const a = (i / seg) * Math.PI * 2, nx = Math.cos(a) / r[1], nz = Math.sin(a) / r[2], l = Math.hypot(nx, nz);
        const uv = wrap ? [1 - i / seg, wrap(r[0])] : [0.5, 0.01];
        out.push(this.vert([cx + (r[5] || 0) + Math.cos(a) * r[1], r[0], cz + Math.sin(a) * r[2]], [nx / l, 0, nz / l], uv, c, r[4]));
      }
      return out;
    };
    for (let k = 0; k < rings.length - 1; k++) {
      const c = new THREE.Color(rings[k][3]), a = row(rings[k], c), b = row(rings[k + 1], c); // rings run top to bottom
      for (let i = 0; i < seg; i++) this.idx.push(a[i], a[i + 1], b[i], a[i + 1], b[i + 1], b[i]);
    }
  }
  ball(x, y, z, rx, ry, rz, color, bone, from = 0, to = Math.PI) {
    const c = new THREE.Color(color), S = 12, R = 8, rows = [];
    for (let j = 0; j <= R; j++) {
      const t = from + ((to - from) * j) / R, row = [];
      for (let i = 0; i <= S; i++) {
        const a = (i / S) * Math.PI * 2, n = [Math.sin(t) * Math.cos(a), Math.cos(t), Math.sin(t) * Math.sin(a)];
        row.push(this.vert([x + n[0] * rx, y + n[1] * ry, z + n[2] * rz], n, [0.5, 0.01], c, [[bone, 1]]));
      }
      rows.push(row);
    }
    for (let j = 0; j < R; j++) for (let i = 0; i < S; i++) this.idx.push(rows[j][i], rows[j][i + 1], rows[j + 1][i], rows[j][i + 1], rows[j + 1][i + 1], rows[j + 1][i]);
  }
  geometry() {
    const g = new THREE.BufferGeometry(), f = (a, n) => new THREE.Float32BufferAttribute(a, n);
    g.setAttribute('position', f(this.pos, 3)); g.setAttribute('normal', f(this.nor, 3)); g.setAttribute('uv', f(this.uv, 2)); g.setAttribute('color', f(this.col, 3));
    g.setAttribute('skinIndex', new THREE.Uint16BufferAttribute(this.si, 4)); g.setAttribute('skinWeight', f(this.sw, 4));
    g.setIndex(this.idx); return g;
  }
}

/** Shirt texture: pattern all round, number and surname on the back (u = 0.5). Bottom strip stays white. */
function shirtTexture(kit, p) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 256;
  const x = c.getContext('2d');
  x.fillStyle = kit.shirt; x.fillRect(0, 0, 512, 256); x.fillStyle = kit.second;
  if (kit.pattern === 'hoops') for (let y = 40; y < 240; y += 68) x.fillRect(0, y, 512, 34);
  if (kit.pattern === 'stripes') for (let i = 0; i < 512; i += 64) x.fillRect(i + 16, 0, 32, 256);
  if (kit.pattern === 'sash') for (const o of [0, 512]) { x.save(); x.translate(o, 130); x.rotate(-0.85); x.fillRect(-170, -26, 340, 52); x.restore(); }
  x.fillRect(0, 0, 512, 9);
  x.textAlign = 'center';
  x.font = '800 128px "Archivo Variable", sans-serif'; x.lineWidth = 12; x.strokeStyle = kit.shirt; x.fillStyle = kit.num;
  x.strokeText(p.num, 256, 176); x.fillText(p.num, 256, 176);
  x.font = '700 24px "Archivo Variable", sans-serif'; x.lineWidth = 7;
  const n = p.name.split(' ').pop().toUpperCase(); x.strokeText(n, 256, 58); x.fillText(n, 256, 58);
  x.fillStyle = '#fff'; x.fillRect(0, 246, 512, 10);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

export const KEEPER_KITS = [
  { shirt: '#9bd62f', second: '#2c4a0c', pattern: 'sleeves', shorts: '#2c4a0c', socks: '#9bd62f', num: '#16260a' },
  { shirt: '#ff6f61', second: '#5e1420', pattern: 'sleeves', shorts: '#5e1420', socks: '#ff6f61', num: '#3c0a12' },
];

export class Figure {
  constructor(p, kit) {
    const h = (n) => { const s = Math.sin((p.id + 1) * 127.1 + n * 311.7 + p.name.length * 17.3) * 43758.5; return s - Math.floor(s); };
    const skin = SKIN[Math.floor(h(1) * SKIN.length)], hair = HAIR[Math.floor(h(2) * HAIR.length)];
    const boots = ['#f4f4ee', '#ff7a2f', '#1b1b1d', '#36c5d8'][Math.floor(h(3) * 4)];
    const b = new Builder(), W = '#ffffff', keeper = p.role === 'GK';
    const H = [[B.hips, 1]], C = [[B.chest, 1]], HC = [[B.hips, 0.5], [B.chest, 0.5]];
    const wrap = (y) => lerp(0.05, 1, clamp((y - 0.92) / 0.61, 0, 1));
    b.loft(0, 0, [[1.545, 0.055, 0.065, W, C], [1.52, 0.08, 0.135, W, C], [1.47, 0.1, 0.19, W, C], [1.38, 0.122, 0.2, W, C], [1.26, 0.122, 0.182, W, C], [1.12, 0.11, 0.165, W, HC], [1.02, 0.115, 0.17, W, H], [0.91, 0.136, 0.194, W, H]], 20, wrap);
    b.loft(0, 0, [[1.0, 0.1, 0.15, kit.shorts, H], [0.9, 0.118, 0.172, kit.shorts, H], [0.84, 0.115, 0.175, kit.shorts, H], [0.8, 0.02, 0.05, kit.shorts, H]], 14);
    b.loft(0, 0, [[1.62, 0.05, 0.05, skin, [[B.head, 1]]], [1.5, 0.056, 0.058, skin, C]], 10);
    b.ball(0.012, 1.69, 0, 0.098, 0.122, 0.082, skin, B.head);
    b.ball(0.108, 1.675, 0, 0.018, 0.02, 0.014, skin, B.head);
    if (h(4) > 0.1) {
      const big = h(5) > 0.75 ? 0.022 : 0;
      b.ball(-0.012, 1.705, 0, 0.102 + big, 0.122 + big, 0.09 + big, hair, B.head, 0, 1.25);
      b.ball(-0.04, 1.69, 0, 0.075 + big, 0.1, 0.084 + big, hair, B.head);
    }
    const sleeve = kit.pattern === 'sleeves' ? kit.second : kit.shirt, cuff = kit.pattern === 'sleeves' ? kit.shirt : kit.second;
    for (const [s, th, sh, ft, ua, fa] of [[-1, B.thL, B.shL, B.ftL, B.uaL, B.faL], [1, B.thR, B.shR, B.ftR, B.uaR, B.faR]]) {
      const z = s * 0.1, T = [[th, 1]], S = [[sh, 1]], K = [[th, 0.5], [sh, 0.5]];
      b.loft(0, z, [[0.93, 0.06, 0.06, kit.shorts, [[B.hips, 0.6], [th, 0.4]]], [0.86, 0.1, 0.092, kit.shorts, T], [0.62, 0.105, 0.098, kit.shorts, T], [0.615, 0.08, 0.075, kit.shorts, T]], 12);
      b.loft(0, z, [[0.7, 0.08, 0.075, skin, T], [0.56, 0.064, 0.06, skin, T], [0.48, 0.056, 0.053, skin, K], [0.42, 0.053, 0.05, kit.socks, S], [0.33, 0.06, 0.053, kit.socks, S, -0.012], [0.2, 0.046, 0.042, kit.socks, S], [0.07, 0.036, 0.034, kit.socks, S]], 10);
      b.ball(0.055, 0.045, z, 0.135, 0.046, 0.048, boots, ft); b.ball(-0.02, 0.07, z, 0.055, 0.05, 0.042, boots, ft);
      const az = s * 0.2, U = [[ua, 1]], F = [[fa, 1]], E = [[ua, 0.5], [fa, 0.5]];
      b.ball(0, SHOULDER, s * 0.185, 0.066, 0.062, 0.066, sleeve, ua);
      const low = keeper ? sleeve : skin;
      b.loft(0, az, [[1.47, 0.062, 0.06, sleeve, U], [1.3, 0.062, 0.06, cuff, U], [1.27, 0.062, 0.06, low, U], [1.265, 0.044, 0.042, low, U], [1.18, 0.04, 0.038, low, E], [1.1, 0.041, 0.037, low, F], [0.95, 0.029, 0.027, low, F]], 10);
      b.ball(0.004, 0.905, az, keeper ? 0.05 : 0.035, keeper ? 0.075 : 0.058, keeper ? 0.04 : 0.024, keeper ? '#f6f3e6' : skin, fa);
    }
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, map: shirtTexture(kit, p), roughness: 0.72 });
    this.mesh = new THREE.SkinnedMesh(b.geometry(), this.material);
    this.mesh.castShadow = true; this.mesh.frustumCulled = false;
    this.bones = JOINTS.map(() => new THREE.Bone());
    JOINTS.forEach(([par, x, y, z], i) => {
      const q = par < 0 ? [0, 0, 0, 0] : JOINTS[par];
      this.bones[i].position.set(x - (par < 0 ? 0 : q[1]), y - (par < 0 ? 0 : q[2]), z - (par < 0 ? 0 : q[3]));
      if (par >= 0) this.bones[par].add(this.bones[i]);
    });
    this.mesh.add(this.bones[0]); this.mesh.updateMatrixWorld(true); this.mesh.bind(new THREE.Skeleton(this.bones));
    const size = keeper || p.pos === 'CB' ? 1.04 : 0.97 + h(6) * 0.05; this.mesh.scale.setScalar(size);
    this.phase = h(7) * 6; this.last = 'run';
    this.cur = pose();
  }

  dispose() { this.mesh.geometry.dispose(); this.material.map.dispose(); this.material.dispose(); this.mesh.skeleton.dispose(); }

  update(m, p, a, dt, time) {
    this.mesh.visible = !p.off;
    if (p.off) return;
    const x = lerp(p.px, p.x, a), z = lerp(p.pz, p.z, a);
    const dd = Math.atan2(Math.sin(p.dir - p.pdir), Math.cos(p.dir - p.pdir));
    this.mesh.position.set(x, 0, z); this.mesh.rotation.y = -(p.pdir + dd * a);
    const speed = Math.hypot(p.vx, p.vz), fwd = p.vx * Math.cos(p.dir) + p.vz * Math.sin(p.dir);
    this.phase += (dt * speed * Math.PI * 2 * (fwd < -0.3 ? -1 : 1)) / (1.35 + speed * 0.34);
    const t = pose(); let rate = 16;

    const amp = clamp(speed / 7.5, 0, 1.1), s = Math.sin(this.phase), c = Math.cos(this.phase), run = clamp(speed / 1.2, 0, 1);
    const A = (0.22 + amp * 0.68) * run;
    t.thL = s * A + 0.12 * amp; t.thR = -s * A + 0.12 * amp;
    t.knL = -(0.12 + (0.35 + amp * 1.35) * Math.max(0, c) * run + 0.15 * amp); t.knR = -(0.12 + (0.35 + amp * 1.35) * Math.max(0, -c) * run + 0.15 * amp);
    t.arL = -s * A * 0.95; t.arR = s * A * 0.95; t.elL = t.elR = 0.35 + amp * 1.1; t.abL = t.abR = 0.13 + amp * 0.1;
    t.lean = -(0.04 + amp * 0.2); t.twist = s * 0.2 * run * amp; t.hop = Math.abs(c) * 0.045 * amp;
    if (run < 1) { const br = Math.sin(time * 1.9 + p.id) * 0.02; t.lean += br; t.knL -= 0.08; t.knR -= 0.08; t.thL += 0.05; t.thR += 0.03; }
    if (p.wish.face !== null && p.role !== 'GK') { t.lean -= 0.15; t.knL -= 0.35; t.knR -= 0.35; t.thL += 0.3; t.thR += 0.3; t.abL = t.abR = 0.55; }
    if (p.role === 'GK' && p.state === 'run' && !p.hands && speed < 3 && Math.abs(m.ball.x - p.x) < 34) { t.lean = -0.3; t.knL -= 0.4; t.knR -= 0.4; t.thL += 0.35; t.thR += 0.3; t.abL = t.abR = 0.5; t.elL = t.elR = 0.8; t.arL = t.arR = 0.35; }
    if (p.hands) {
      const over = m.phase === 'restart' && m.restart.type === 'throwin';
      t.arL = t.arR = over ? 2.9 : 0.75; t.elL = t.elR = over ? 0.35 : 1.0; t.abL = t.abR = over ? 0.1 : -0.12;
    }
    if (p.kick) {
      const k = p.kick.t; rate = 34;
      if (p.kick.type === 'shot' || p.kick.type === 'pass') {
        const big = p.kick.type === 'shot' ? 1 : 0.6;
        if (k < 0.12) { t.thR = -0.85 * big; t.knR = -1.5 * big; } else if (k < 0.34) { t.thR = lerp(0.35, 1.25, (k - 0.12) / 0.22) * big; t.knR = -0.12; } else { t.thR = 0.5 * big; t.knR = -0.4; }
        t.thL = -0.12; t.knL = -0.28; t.abL = 0.95 * big; t.arL = 0.5 * big; t.arR = -0.6 * big; t.lean = 0.1 * big; t.twist = (k < 0.12 ? 0.35 : -0.35) * big;
      } else if (p.kick.type === 'header') { t.lean = k < 0.16 ? 0.3 : -0.55; t.hop = Math.sin(clamp(k / 0.5, 0, 1) * Math.PI) * 0.45; t.abL = t.abR = 0.8; t.knL = -0.8; t.knR = -0.6; } else { t.arL = t.arR = k < 0.18 ? 2.9 : 1.2; t.elL = t.elR = 0.25; t.lean = -0.3; }
    }
    if (p.state === 'tackle') { t.thR = 0.95; t.knR = -0.15; t.thL = -0.3; t.knL = -0.7; t.lean = 0.12; t.abL = 0.7; t.abR = 0.6; rate = 28; }
    const st = p.state === 'down' ? this.last : p.state;
    if (p.state !== 'down') this.last = p.state === 'run' && this.last !== 'run' && !p.off ? 'run' : p.state;
    const rising = p.state === 'down' && p.t < 0.28;
    if (!rising) {
      if (st === 'slide') { t.pitch = 1.05; t.hip = 0.24; t.thR = 0.95; t.knR = -0.1; t.thL = 0.7; t.knL = -1.5; t.lean = -0.5; t.abL = t.abR = 0.8; t.arL = t.arR = -0.6; rate = 20; } else if (st === 'dive' && p.dive) {
        const f = p.state === 'dive' ? 1 - p.t / p.dur : 1;
        t.roll = p.dive.side * lerp(0.7, 1.5, Math.min(1, f * 2)); t.hip = p.state === 'dive' ? lerp(0.7, 0.45 + p.dive.high * 1.05, Math.sin(Math.min(1, f * 1.2) * Math.PI)) : 0.2;
        t.arL = t.arR = 2.9; t.elL = t.elR = 0.15; t.abL = t.abR = 0.1; t.thL = 0.2; t.thR = -0.2; t.knL = -0.5; t.knR = -0.7; t.lean = 0; rate = 22;
      } else if (p.state === 'down') { t.pitch = -1.35; t.hip = 0.22; t.arL = 1.6; t.arR = 1.9; t.elL = t.elR = 0.7; t.thL = 0.1; t.thR = -0.1; t.knL = -0.4; t.knR = -0.9; t.lean = 0; rate = 12; }
    }
    if (m.phase === 'goal' && p.team === m.goalTeam && m.phaseT > 0.3) {
      const wave = Math.sin(time * 9 + p.id);
      if (p === m.scorer) { t.abL = 1.45 + wave * 0.12; t.abR = 1.45 - wave * 0.12; t.elL = t.elR = 0.1; t.arL = t.arR = 0; } else { t.arL = 2.7 + wave * 0.2; t.arR = 2.7 - wave * 0.2; t.elL = t.elR = 0.3; if (speed < 1) t.hop = Math.max(0, wave) * 0.25; }
    } else if (m.phase === 'goal' && p.team !== m.goalTeam && m.phaseT > 0.8) { t.lean = -0.25; t.abL = t.abR = 0.35; t.elL = t.elR = 1.5; }

    const q = this.cur, k = 1 - Math.exp(-dt * rate);
    const legs = p.state === 'run' && !p.kick && speed > 2.5 ? 1 - Math.exp(-dt * 40) : k; // keep the stride crisp
    for (const n in t) if (n !== 'hip') q[n] += (t[n] - q[n]) * (/^(th|kn|ar)/.test(n) ? legs : k);
    // stand on the lower foot unless the pose sets its own hip height
    const reach = (th, kn) => THIGH * Math.cos(th) + SHIN * Math.cos(th + kn);
    const hip = t.hip ?? Math.max(reach(q.thL, q.knL), reach(q.thR, q.knR)) + 0.11;
    q.hip += (hip - q.hip) * (t.hip === null ? 1 - Math.exp(-dt * 30) : k);

    const [hips, chest, head, thL, shL, ftL, thR, shR, ftR, uaL, faL, uaR, faR] = this.bones;
    hips.position.y = q.hip + q.hop; hips.rotation.set(q.roll, 0, q.pitch);
    chest.rotation.set(0, q.twist, q.lean); head.rotation.z = -q.lean * 0.7 - q.pitch * 0.6;
    thL.rotation.z = q.thL; shL.rotation.z = q.knL; ftL.rotation.z = -(q.thL + q.knL) * 0.55;
    thR.rotation.z = q.thR; shR.rotation.z = q.knR; ftR.rotation.z = -(q.thR + q.knR) * 0.55;
    uaL.rotation.set(q.abL, 0, q.arL); uaR.rotation.set(-q.abR, 0, q.arR); faL.rotation.z = q.elL; faR.rotation.z = q.elR;
  }
}

function pose() { return { thL: 0, thR: 0, knL: 0, knR: 0, arL: 0, arR: 0, elL: 0, elR: 0, abL: 0, abR: 0, lean: 0, twist: 0, hop: 0, pitch: 0, roll: 0, hip: null }; }
