// A footballer: one skinned mesh posed every frame from the clips in player.glb.
// Local axes: +x forward, y up, -z is the player's left. See rig/ for loading, pose maths and kit painting.
import * as THREE from 'three';
import { strideLength, GAITS } from '../sim/gait.js';
import { rig, loadPlayer, geometryFor, hairStyles, NJ, J } from './rig/load.js';
import { newPose, blend, blendLoop, rotate, solve, reach, place, writeMatrices, mulq, R, P, HX, SIZE } from './rig/pose.js';
import { paint, SKIN, HAIR } from './rig/paint.js';

export async function loadRig() { return loadPlayer(); }

export const KEEPER_KITS = [
  { shirt: '#9bd62f', second: '#2c4a0c', pattern: 'sleeves', shorts: '#2c4a0c', socks: '#9bd62f', num: '#16260a' },
  { shirt: '#ff6f61', second: '#5e1420', pattern: 'sleeves', shorts: '#5e1420', socks: '#ff6f61', num: '#3c0a12' },
];

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v), lerp = (a, b, t) => a + (b - a) * t;
const ramp = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
const wrap = (a) => a - Math.PI * 2 * Math.round(a / (Math.PI * 2));
const TICK = 1 / 60;

// which joints a layer drives
const mask = (f) => new Float32Array(NJ).map((_, j) => f(j));
const isLeg = (j) => (j >= J.ThighL && j <= J.ToeL) || j >= J.ThighR, isArm = (j) => (j >= J.ShoulderL && j <= J.HandL) || (j >= J.ShoulderR && j <= J.HandR);
const UPPER = mask((j) => (j === 0 || isLeg(j) ? 0 : 1)), LEGS = mask((j) => (j === 0 || isLeg(j) ? 1 : 0)), ARMS = mask((j) => (isArm(j) ? 1 : 0));
const LEG = { L: mask((j) => (j >= J.ThighL && j <= J.ToeL ? 1 : 0)), R: mask((j) => (j >= J.ThighR ? 1 : 0)) };
const SIDE = [{ thigh: J.ThighL, shin: J.ShinL, foot: J.FootL, toe: J.ToeL, z: -1 }, { thigh: J.ThighR, shin: J.ShinR, foot: J.FootR, toe: J.ToeR, z: 1 }];

// When the ball is struck inside each clip, in seconds. Change these if you retime a kick in Blender.
export const STRIKE = { kick_pass: 0.4, kick_shot: 0.4, header: 0.4, trap: 0.18, throw_in: 0.3, gk_throw: 0.4 };
// clip, seconds of wind-up shown before the strike, seconds held after it, fade-out
const KICKS = {
  pass: ['kick_pass', 0.2, 0.16, 0.2], shot: ['kick_shot', 0.27, 0.3, 0.22], finesse: ['kick_shot', 0.25, 0.26, 0.2], lob: ['kick_shot', 0.25, 0.22, 0.2], punt: ['kick_shot', 0.3, 0.34, 0.2],
  header: ['header', 0.3, 0.3, 0.2], trap: ['trap', 0.18, 0.12, 0.18], throwin: ['throw_in', 0.3, 0.3, 0.25], throw: ['gk_throw', 0.32, 0.3, 0.25],
};
const SKILLS = { stepover: 'stepover', roll: 'roll', dragback: 'dragback', cut: 'cut' };

const QUICK = mask((j) => (isLeg(j) ? 38 : isArm(j) ? 26 : 13)); // radians a second
const pose = newPose(), q4 = new Float64Array(4), tmp = new Float64Array(4), FEET = new Float64Array(22);

class RigSkeleton extends THREE.Skeleton {
  constructor() { super(Array.from({ length: NJ }, () => new THREE.Bone()), Array.from({ length: NJ }, () => new THREE.Matrix4())); this.computeBoneTexture(); }
  update() { this.boneTexture.needsUpdate = true; } // the matrices are written by Figure.update
}

export class Figure {
  constructor(p, kit) {
    let seed = 2166136261; for (const c of p.name + '#' + p.id) seed = Math.imul(seed ^ c.charCodeAt(0), 16777619);
    const rnd = () => { seed = Math.imul(seed ^ (seed >>> 15), 0x2c1b3c6d); seed = Math.imul(seed ^ (seed >>> 12), 0x297a2d39); seed ^= seed >>> 15; return (seed >>> 0) / 4294967296; };
    const pick = (a) => a[Math.floor(rnd() * a.length)], keeper = p.role === 'GK', styles = hairStyles(), tone = Math.floor(rnd() * SKIN.length);
    const boots = pick(['#f4f4ee', '#ff7a2f', '#1b1b1d', '#36c5d8', '#e8344e', '#d8f04a']);
    const look = { skin: SKIN[tone], hair: tone > 2 ? pick(HAIR.slice(0, 2)) : pick(HAIR), boots, sole: boots === '#1b1b1d' ? '#e9e9e4' : '#23262b', keeper, beard: rnd() < 0.35 ? (rnd() < 0.5 ? 1 : 2) : 0 };
    let style = rnd() < 0.08 ? null : pick(styles); if (style === 'hairafro' && tone < 3) style = 'haircurls';
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, map: paint(kit, p, look), roughness: 0.78, metalness: 0 });
    this.mesh = new THREE.SkinnedMesh(geometryFor(style, keeper), this.material);
    this.mesh.bindMode = THREE.DetachedBindMode; this.skeleton = new RigSkeleton(); this.mesh.bind(this.skeleton, new THREE.Matrix4());
    this.mesh.castShadow = true; this.mesh.receiveShadow = false; this.mesh.boundingSphere = this.mesh.geometry.boundingSphere.clone();
    // the model stands 1.82 m in boots; players run from about 1.75 to 1.92
    this.size = (keeper ? 1.035 : p.role === 'CB' || p.pos === 'CB' ? 1.015 : 0.965) + rnd() * 0.02 + (keeper ? 0 : rnd() * 0.02); this.mesh.scale.setScalar(this.size);

    this.seed = rnd(); this.out = newPose(); this.off = new Float32Array(SIZE); this.fade = 0; this.fadeLen = 0.12; this.mode = '';
    this.ph = this.seed; this.lean = [0, 0]; this.look = [0, 0]; this.vel = [0, 0]; this.go = [0, 0]; this.swap = false; this.crouch = 0; this.stand = [0, 0]; this.yaw = 0; this.turn = 0;
    this.kick = { type: '', t: 9, contact: 0.1, foot: 'R', age: 0, shown: 0, high: 1, leap: false, live: false }; this.skill = { type: '', t: 9, dur: 0.5, side: 1, w: 0 }; this.handW = 0; this.moodW = 0;
    this.lock = [0, 1].map(() => ({ on: false, x: 0, z: 0, dx: 0, dz: 0, step: 0, fx: 0, fz: 0 }));
    this.x = p.x; this.z = p.z; this.dir = p.dir ?? 0; this.feet = new Float64Array(6); this.palms = new Float64Array(3); this.first = true;
  }

  dispose() { this.material.map.dispose(); this.material.dispose(); this.skeleton.dispose(); } // geometry is shared

  /** World position of the boot ('L' or 'R'), as of the last update. */
  footPosition(side, target) { const o = side === 'L' ? 0 : 3; return target.set(this.feet[o], this.feet[o + 1], this.feet[o + 2]); }
  /** World position of the point between the palms, for a ball that is being held. */
  handPosition(target) { return target.set(this.palms[0], this.palms[1], this.palms[2]); }

  update(m, p, alpha, dt, time) {
    this.mesh.visible = !p.off; if (p.off) return;
    const px = p.px ?? p.x, pz = p.pz ?? p.z, pd = p.pdir ?? p.dir, x = lerp(px, p.x, alpha), z = lerp(pz, p.z, alpha), dir = pd + wrap(p.dir - pd) * alpha, c = Math.cos(dir), s = Math.sin(dir);
    if (this.first || Math.hypot(x - this.x, z - this.z) > 2) { this.lock[0].on = this.lock[1].on = false; this.lock[0].dx = this.lock[0].dz = this.lock[1].dx = this.lock[1].dz = 0; this.lean[0] = this.lean[1] = 0; this.vel[0] = p.vx || 0; this.vel[1] = p.vz || 0; }
    this.x = x; this.z = z; this.dir = dir; const mesh = this.mesh; mesh.position.set(x, 0, z); mesh.rotation.y = -dir;

    const vx = p.vx || 0, vz = p.vz || 0, speed = Math.hypot(vx, vz), back = (1 - alpha) * TICK, kv = this.first ? 1 : 1 - Math.exp(-dt * 17);
    this.go[0] += (vx * c + vz * s - this.go[0]) * kv; this.go[1] += (-vx * s + vz * c - this.go[1]) * kv; // velocity as the legs see it: it changes over a few frames, never at once
    if (p.phase === undefined) this.ph += (dt * speed) / strideLength(speed); else { const a = p.pphase ?? p.phase, d = p.phase - a; this.ph = a + (d - Math.round(d)) * alpha; }

    // ---- choose what the body is doing
    const thru = (p.state ?? 'run') === 'run' && p.lunge > 0; // he has won it already, but the leg still has to finish its swing
    const st = thru ? 'tackle' : p.state ?? 'run', left = thru ? p.lunge + back : Math.max(0, (p.t || 0) + back), dur = thru ? 0.5 : p.dur || 0.5, u = clamp(1 - left / dur, 0, 1), from = p.downFrom ?? 'fall', mode = st === 'down' ? 'down-' + from : st;
    const ease = (k, on, up, down) => clamp(k + (on ? dt / up : -dt / down), 0, 1);
    let grounded = true;
    if (mode === 'slide') { blend(pose, rig.clips.slide, (dur - left) / 0.34); grounded = false; }
    else if (mode === 'dive') { const d = p.dive ?? { side: 1, high: 0 }, a = clamp(u * 1.04, 0, 1); this.diveL = d.side < 0; blend(pose, this.clip('gk_dive_low', this.diveL), a); blend(pose, this.clip('gk_dive_high', this.diveL), a, clamp(d.high ?? 0, 0, 1)); grounded = false; }
    else if (mode === 'down-slide') { blend(pose, rig.clips.slide_up, u); grounded = false; }
    else if (mode === 'down-dive') { blend(pose, this.clip('gk_up', this.diveL), 1 - left / Math.max(0.6, Math.min(dur, 1))); grounded = left < 0.2; }
    else if (mode === 'down-fall' && dur > 0.8) { const up = Math.min(1, dur * 0.62), t = dur - left; if (left > up) blend(pose, rig.clips.fall, t / Math.min(0.44, dur - up)); else { blend(pose, rig.clips.get_up, 1 - left / up); if (left + dt >= up) this.swap = true; } grounded = left < 0.2; }
    else this.upright(m, p, st, u, Math.hypot(this.go[0], this.go[1]), this.go[0], this.go[1], dt, time, back);

    // ---- joins between states: carry the difference over and let it die away
    if (mode !== this.mode || this.swap) {
      const old = this.out; this.fadeLen = this.swap && mode === this.mode ? 0.12 : mode === 'run' ? 0.18 : mode === 'dive' || mode === 'slide' ? 0.1 : 0.13; this.swap = false; this.fade = this.first ? 0 : 1; this.mode = mode;
      for (let j = 0; j < NJ; j++) { const o = j * 4; tmp[0] = -pose[o]; tmp[1] = -pose[o + 1]; tmp[2] = -pose[o + 2]; tmp[3] = pose[o + 3]; mulq(old, o, tmp, 0, this.off, o); if (this.off[o + 3] < 0) for (let k = 0; k < 4; k++) this.off[o + k] *= -1; }
      for (let k = 0; k < 3; k++) this.off[HX + k] = old[HX + k] - pose[HX + k];
    }
    if (this.fade > 0) {
      const f = this.fade, w = f * f * (3 - 2 * f); this.fade = Math.max(0, f - dt / this.fadeLen);
      for (let j = 0; j < NJ; j++) { const o = j * 4; let a = this.off[o] * w, b = this.off[o + 1] * w, d = this.off[o + 2] * w, e = this.off[o + 3] * w + 1 - w; const n = 1 / Math.sqrt(a * a + b * b + d * d + e * e); q4[0] = a * n; q4[1] = b * n; q4[2] = d * n; q4[3] = e * n; mulq(q4, 0, pose, o, pose, o); }
      for (let k = 0; k < 3; k++) pose[HX + k] += this.off[HX + k] * w;
    }
    if (!this.first) for (let j = 0; j < NJ; j++) { // no joint can whip round faster than a real one
      const o = j * 4, b = this.out; let d = pose[o] * b[o] + pose[o + 1] * b[o + 1] + pose[o + 2] * b[o + 2] + pose[o + 3] * b[o + 3]; const top = QUICK[j] * dt * 0.5, sg = d < 0 ? -1 : 1; d *= sg;
      if (top < 1.5 && d < Math.cos(top)) { const h = Math.acos(d < 1 ? d : 1), si = Math.sin(h), e = Math.sin(h - top) / si, g = (sg * Math.sin(top)) / si; for (let k = 0; k < 4; k++) pose[o + k] = b[o + k] * e + pose[o + k] * g; }
    }
    this.out.set(pose);

    // ---- lean: into the turn, forward when pushing off, back when braking
    let ax = p.ax, az = p.az; if (ax === undefined) { const k = dt > 0 ? 1 / Math.max(dt, 0.008) : 0; ax = (vx - this.vel[0]) * k; az = (vz - this.vel[1]) * k; } this.vel[0] = vx; this.vel[1] = vz;
    const free = grounded && st !== 'down' ? 1 : 0, af = (ax * c + az * s) * free, ar = (-ax * s + az * c) * free, lk = 1 - Math.exp(-dt * 11), hot = ramp(0.5, 3, speed + Math.hypot(af, ar) * 0.1);
    this.lean[0] += (clamp(Math.atan(af / 9.81) * 0.4, -0.36, 0.28) * hot - this.lean[0]) * lk; this.lean[1] += (clamp(Math.atan(ar / 9.81) * 0.55, -0.42, 0.42) * hot - this.lean[1]) * lk;
    solve(pose); this.tip(this.lean[0], this.lean[1], free * this.crouch); this.gaze(m, st, dt, c, s, alpha);
    this.hands(m, p, st, u, dt, c, s, alpha); this.plant(grounded, speed, dt, c, s);
    writeMatrices(this.skeleton.boneMatrices); this.first = false;
    for (let i = 0; i < 2; i++) { const t = SIDE[i].toe * 3, f = SIDE[i].foot * 3, X = (P[t] * 0.65 + P[f] * 0.35) * this.size, Z = (P[t + 2] * 0.65 + P[f + 2] * 0.35) * this.size; this.feet[i * 3] = x + X * c - Z * s; this.feet[i * 3 + 1] = (P[t + 1] * 0.65 + P[f + 1] * 0.35) * this.size; this.feet[i * 3 + 2] = z + X * s + Z * c; }
  }

  /** Tip the body about the ground under it and sink the hips, leaving both feet where the stride put them. */
  tip(f, r, sink) {
    const a = Math.hypot(f, r); if (a < 0.003 && sink < 0.002) return;
    for (let i = 0; i < 2; i++) { const { foot, toe } = SIDE[i], o = i * 11; for (let k = 0; k < 3; k++) FEET[o + k] = P[foot * 3 + k]; for (let k = 0; k < 4; k++) { FEET[o + 3 + k] = R[foot * 4 + k]; FEET[o + 7 + k] = R[toe * 4 + k]; } }
    if (a > 0.003) {
      const h = Math.sin(a / 2) / a, y = pose[HX + 1]; q4[0] = r * h; q4[1] = 0; q4[2] = -f * h; q4[3] = Math.cos(a / 2); mulq(q4, 0, pose, 0, pose, 0);
      pose[HX] += (f / a) * Math.sin(a) * y; pose[HX + 2] += (r / a) * Math.sin(a) * y; pose[HX + 1] = y * Math.cos(a); rotate(pose, J.Spine, 0, 0, 1, -f * 0.3); rotate(pose, J.Neck, 0, 0, 1, f * 0.5);
    }
    pose[HX + 1] -= sink; solve(pose);
    for (let i = 0; i < 2; i++) { const { thigh, shin, foot, toe } = SIDE[i], o = i * 11; reach(thigh, shin, foot, FEET[o], FEET[o + 1], FEET[o + 2], 1, 0, 0); for (let k = 0; k < 4; k++) R[foot * 4 + k] = FEET[o + 3 + k]; place(toe); for (let k = 0; k < 4; k++) R[toe * 4 + k] = FEET[o + 7 + k]; }
  }

  clip(name, flip) { const k = rig.clips[name]; return flip ? k.flip : k; }

  /** Standing, moving in any direction, and everything layered on top of that. Writes `pose`. */
  upright(m, p, st, u, speed, vf, vr, dt, time, back) {
    const C = rig.clips, ph = this.ph, keeper = p.role === 'GK', bx = m.ball ? m.ball.x - p.x : 99, k6 = 1 - Math.exp(-dt * 9);
    // stance: 0 relaxed, 1 crouched and ready; keepers have their own
    const set = keeper && !p.hands && st === 'run' && Math.abs(bx) < 36 && m.phase !== 'goal', busy = p.jockey ? 1 : p.shield ? 0.8 : p.close ? 0.45 : 0; this.busy = busy;
    this.stand[0] += (busy - this.stand[0]) * k6; this.stand[1] += ((set ? 1 : 0) - this.stand[1]) * k6; const ready = this.stand[0], gk = this.stand[1] * (1 - ramp(3.5, 6, speed));
    const idle = time * 0.4 * (0.9 + this.seed * 0.2) + this.seed; blendLoop(pose, C.idle, idle); blendLoop(pose, C.ready, time * 0.9 + this.seed, ready * 0.9); blendLoop(pose, C.gk_ready, time * 0.85 + this.seed, gk);

    // which way the legs go relative to the chest
    const go = ramp(0.12, 0.5, speed), beta = speed > 0.12 ? Math.atan2(vr, vf) : 0, a = Math.abs(beta), wide = 0.75 * ramp(2.6, 4.4, speed); // quick sideways movement is a run with the hips turned
    let twist = 0;
    if (go > 0) {
      const f = 1 - ramp(1.0 + wide, 1.4 + wide, a), b = ramp(1.85 + wide * 0.4, 2.3 + wide * 0.4, a), side = 1 - f - b, S = strideLength(speed);
      if (f > 0) this.run(speed, ph, go, S);
      if (p.close && this.busy > 0) blendLoop(pose, C.ready, time * 0.9 + this.seed, 0.28 * go, LEGS); // shorter, quicker steps
      const amp = Math.min(1, S / strideLength(2.6)) * go; if (side > 0) blendLoop(pose, vr > 0 ? C.shuffle.flip : C.shuffle, ph, side / (1 - b) * amp); if (b > 0) blendLoop(pose, C.backpedal, ph, b * amp);
      twist = -(f * clamp(beta, -1.25, 1.25) + b * clamp(wrap(beta - Math.PI), -0.8, 0.8)) * go;
      blendLoop(pose, C.ready, time * 0.9 + this.seed, ready * 0.55 * (1 - ramp(5, 8, speed)), UPPER); blendLoop(pose, C.gk_ready, time * 0.85, gk * 0.7, UPPER);
    }
    this.yaw += (twist - this.yaw) * (1 - Math.exp(-dt * 14)); this.crouch += ((ready * 0.045 + (p.close ? 0.015 : 0)) * go - this.crouch) * k6;

    // moods and things carried
    const goal = m.phase === 'goal', won = goal && p.team === m.goalTeam && (m.phaseT ?? 0) > 0.3, lost = goal && p.team !== m.goalTeam && (m.phaseT ?? 0) > 0.8, mood = won || lost; this.moodW = clamp(this.moodW + (mood ? dt / 0.25 : -dt / 0.3), 0, 1); if (mood) this.won = won;
    if (this.moodW > 0) {
      const w = this.moodW * this.moodW * (3 - 2 * this.moodW), still = 1 - ramp(0.6, 1.8, speed), t = time * (1.05 + this.seed * 0.2) + this.seed * 3;
      if (this.won) { if (p === m.scorer || this.seed > 0.45) blendLoop(pose, C.celebrate_run, t, w * (1 - still * 0.9), UPPER); else blend(pose, C.celebrate, 0.35 + 0.08 * Math.sin(t * 9), w * (1 - still), ARMS); blendLoop(pose, C.celebrate, t * 1.15, w * still); }
      else { blendLoop(pose, C.dejected, time * 0.4 + this.seed, w * still); blendLoop(pose, C.dejected, time * 0.4 + this.seed, w * (1 - still) * 0.6, UPPER); }
    }
    const over = p.hands && m.phase === 'restart' && m.restart?.type === 'throwin'; this.over = over; this.handW = clamp(this.handW + (p.hands ? dt / 0.14 : -dt / 0.12), 0, 1);
    if (this.handW > 0) { if (p.hands) this.wasOver = over; if (this.wasOver) { blend(pose, C.throw_in, 0, this.handW, UPPER); blend(pose, C.throw_in, 0, this.handW * (1 - go), LEGS); } else blendLoop(pose, C.gk_hold, time * 0.8, this.handW, UPPER); }

    if (st === 'tackle') { if (this.mode !== 'tackle' && m.ball) this.tackleL = (m.ball.z - p.z) * Math.cos(p.dir) < (m.ball.x - p.x) * Math.sin(p.dir); /* the foot nearer the ball */ blend(pose, this.clip('tackle', this.tackleL), u, ramp(0, 0.12, u) * (1 - (p.state === 'tackle' ? ramp(0.82, 1, u) : ramp(0.5, 0.85, u)))); }
    if (st === 'down') { const w = Math.sin(Math.PI * Math.min(1, u * 1.05)); blend(pose, C.fall, 0.05 + 0.22 * w, w * 0.75); } // clipped, a hand down, and up again
    if (st === 'stumble') { const w = ramp(0, 0.15, u) * (1 - ramp(0.75, 1, u)), q = this.clip('stumble', this.seed > 0.5); blend(pose, q, u, w, UPPER); blend(pose, q, u, w * (1 - 0.65 * ramp(2, 5, speed)), LEGS); }
    this.skills(p, dt, back); this.kicks(m, p, speed, dt, back);

    if (Math.abs(this.yaw) > 0.004) { rotate(pose, 0, 0, 1, 0, this.yaw); const back = clamp(-this.yaw * 0.9, -0.8, 0.8); rotate(pose, J.Spine, 0, 1, 0, back * 0.55); rotate(pose, J.Chest, 0, 1, 0, back * 0.45); }
    // shoulders lead the turn
    const w = p.pdir === undefined ? 0 : wrap(p.dir - p.pdir) * 60; this.turn += (clamp(-w * 0.05, -0.3, 0.3) - this.turn) * (1 - Math.exp(-dt * 12)); if (Math.abs(this.turn) > 0.004) rotate(pose, J.Chest, 0, 1, 0, this.turn);
  }

  /** Walk, jog, run and sprint, all sharing one phase. */
  run(speed, ph, go, S) {
    const C = rig.clips, { walk, jog, run, sprint } = GAITS;
    if (speed <= walk) blendLoop(pose, C.walk, ph, Math.min(1, S / strideLength(walk)) * go);
    else if (speed <= jog) { blendLoop(pose, C.walk, ph); blendLoop(pose, C.jog, ph, (speed - walk) / (jog - walk)); }
    else if (speed <= run) { blendLoop(pose, C.jog, ph); blendLoop(pose, C.run, ph, (speed - jog) / (run - jog)); }
    else { blendLoop(pose, C.run, ph); blendLoop(pose, C.sprint, ph, clamp((speed - run) / (sprint - run), 0, 1)); }
  }

  skills(p, dt, back) {
    const k = this.skill, n = p.skill; if (n) { k.type = n.type; k.t = Math.max(0, n.t - back); k.dur = n.dur || 0.45; k.side = n.side || 1; k.w = Math.min(1, k.w + dt / 0.06); } else { k.t += dt; k.w = Math.max(0, k.w - dt / 0.1); }
    if (k.w <= 0) return; const u = clamp(k.t / k.dur, 0, 1), w = k.w * (1 - ramp(0.85, 1, u));
    if (k.type === 'knock') { this.poke(k.side > 0 ? 'R' : 'L', Math.sin(Math.PI * clamp(u * 2.2, 0, 1)) * 1.6 * k.w); return; }
    const name = SKILLS[k.type]; if (name) blend(pose, this.clip(name, k.side > 0), u, w); // the right boot works when he leaves to the left
  }

  kicks(m, p, speed, dt, back) {
    const k = this.kick, n = p.kick; if (!n && !k.type && p.role !== 'GK') this.rise(m, p); if (n) { if (n.type !== k.type || n.t < k.t - 0.08) { if (!(k.leap && n.type === 'header')) { if (k.shown > 0.1) this.swap = true; k.age = 0; } k.leap = false; } k.type = n.type; k.t = Math.max(0, n.t - back); k.contact = n.contact || 0.1; k.foot = n.foot || 'R'; k.live = true; } else { k.t += dt; k.live = k.leap && k.t < k.contact + 0.05; }
    if (!k.type) return; k.age += dt; const t = k.t, hit = k.contact;
    if (k.type === 'touch') { this.poke(k.foot, Math.sin(Math.PI * clamp(t / (hit * 2 + 0.04), 0, 1)) * 0.8); if (t > hit * 2 + 0.1) k.type = ''; return; }
    const spec = KICKS[k.type]; if (!spec) return; const [name, wind, hold, out] = spec, strike = STRIKE[name], moving = ramp(1.5, 5, speed), h = hold * (1 - 0.45 * moving * (k.type === 'pass' || k.type === 'trap' ? 1 : 0.5));
    const at = t < hit ? strike - Math.min(wind, hit * 1.9) * (1 - t / hit) : strike + (t - hit), fade = 1 - ramp(hit + h, hit + h + out, t); let w = ramp(0, Math.min(0.075, hit * 0.8), t) * fade; w *= ramp(0, 0.055, k.age); k.shown = w; if (!k.live && t < hit) w *= 0.5; if (fade <= 0) { k.type = ''; k.shown = 0; k.leap = false; return; }
    const L = k.foot === 'L', q = this.clip(name, L), f = at / q.dur;
    if (k.type === 'header') { // only as high as the ball asks for
      if (t <= hit && m.ball) k.high = clamp((m.ball.y - 1.72 * this.size) / 0.46, 0.05, 1); blend(pose, q, f, w * k.high, LEGS); blend(pose, q, f, w * (0.45 + 0.4 * k.high), UPPER); return;
    }
    if (k.type === 'trap') { blend(pose, q, f, w, LEG[k.foot]); blend(pose, q, f, w * (1 - moving), LEGS); blend(pose, q, f, w * 0.8, UPPER); }
    else if (k.type === 'throwin' || k.type === 'throw') { blend(pose, q, f, w, UPPER); blend(pose, q, f, w * (1 - moving), LEGS); }
    else { blend(pose, q, f, w); if (k.type === 'finesse') { const r = this.clip('kick_pass', L); blend(pose, r, f * q.dur / r.dur, w * 0.45); } }
    if (k.type === 'lob' || k.type === 'punt') { const b = w * 0.2 * ramp(hit - 0.08, hit, t); rotate(pose, J.Spine, 0, 0, 1, b); rotate(pose, J.Chest, 0, 0, 1, b * 0.6); }
  }

  /** The game decides a header at the moment of contact, so start the jump early when a high ball is about to arrive. */
  rise(m, p) {
    const b = m.ball; if (!b || m.owner || b.y < 1.2 || m.phase !== 'play' || (p.state ?? 'run') !== 'run' || p.cool > 0) return;
    const x = b.x - p.x, z = b.z - p.z, u = (b.vx || 0) - (p.vx || 0), w = (b.vz || 0) - (p.vz || 0), s = u * u + w * w; if (s < 1 || x * x + z * z > 40) return;
    const t = -(x * u + z * w) / s; if (t < 0.06 || t > 0.28) return; const y = b.y + (b.vy || 0) * t - 4.9 * t * t; if (y < 1.75 || y > 2.5 || Math.hypot(x + u * t, z + w * t) > 0.8) return;
    if (!p.queued && m.nearestOpp && m.nearestOpp(p).d > 1.4) return; const k = this.kick; k.type = 'header'; k.contact = 0.28; k.t = 0.28 - t; k.age = 0; k.high = 0.5; k.leap = true;
  }

  /** A nudge of the ball that leaves the stride alone. */
  poke(foot, w) { const s = foot === 'L' ? SIDE[0] : SIDE[1]; rotate(pose, s.thigh, 0, 0, 1, 0.26 * w); rotate(pose, s.shin, 0, 0, 1, 0.22 * w); rotate(pose, s.foot, 0, 0, 1, -0.3 * w); }

  /** Eyes on the ball, within what a neck can do; the head stays level while the body works. */
  gaze(m, st, dt, c, s, alpha) {
    if (!m.ball) return; const hx = P[J.Head * 3], hy = P[J.Head * 3 + 1], hz = P[J.Head * 3 + 2], sz = this.size, b = m.ball, wx = lerp(b.px ?? b.x, b.x, alpha) - this.x, wz = lerp(b.pz ?? b.z, b.z, alpha) - this.z, lx = wx * c + wz * s - hx * sz, lz = -wx * s + wz * c - hz * sz, ly = (b.y || 0) - (hy + 0.08) * sz;
    const o = J.Chest * 4, X = R[o], Y = R[o + 1], Z = R[o + 2], W = R[o + 3], cx = 1 - 2 * (Y * Y + Z * Z), cz = 2 * (X * Z - Y * W), chest = Math.atan2(cz, cx), flat = Math.hypot(lx, lz);
    let rel = flat > 0.25 ? wrap(Math.atan2(lz, lx) - chest) : 0; if (Math.abs(rel) > 2.5) rel = 0; const k = 1 - Math.exp(-dt * 9), on = st === 'run' ? 0.85 : st === 'stumble' || st === 'tackle' ? 0.5 : 0; this.lookW = (this.lookW ?? on) + (on - (this.lookW ?? on)) * k;
    this.look[0] += (clamp(rel, -1.25, 1.25) - this.look[0]) * k; this.look[1] += (clamp(Math.atan2(ly, Math.max(flat, 0.4)), -0.75, 0.7) - this.look[1]) * k;
    const w = this.lookW; if (w < 0.01) return; const yaw = -(chest + this.look[0]) / 2, pit = this.look[1] / 2, sy = Math.sin(yaw), cy = Math.cos(yaw), sp = Math.sin(pit), cp = Math.cos(pit); q4[0] = sy * sp; q4[1] = sy * cp; q4[2] = cy * sp; q4[3] = cy * cp; // yaw, then pitch
    toward(J.Neck, w * 0.45); place(J.Head); toward(J.Head, w);
  }

  /** Hands on the ball when he is holding it, or stretching for it in a dive. */
  hands(m, p, st, u, dt, c, s, alpha) {
    const w = st === 'dive' ? 0.75 * ramp(0.12, 0.35, u) * (1 - ramp(0.62, 0.85, u)) : p.hands ? this.handW * 0.95 : p.role === 'GK' && m.ball && !m.owner && st === 'run' && m.ball.y > 0.5 ? 0.85 * (1 - ramp(0.9, 2.4, Math.hypot(m.ball.x - p.x, m.ball.z - p.z))) : 0, L = J.HandL * 3, H = J.HandR * 3, sz = this.size;
    if (w > 0.01 && m.ball) {
      const b = m.ball, wx = lerp(b.px ?? b.x, b.x, alpha) - this.x, wz = lerp(b.pz ?? b.z, b.z, alpha) - this.z, bx = (wx * c + wz * s) / sz, bz = (-wx * s + wz * c) / sz, by = (lerp(b.py ?? b.y, b.y, alpha) || 0) / sz, mx = (P[L] + P[H]) / 2, my = (P[L + 1] + P[H + 1]) / 2, mz = (P[L + 2] + P[H + 2]) / 2, d = Math.hypot(bx - mx, by - my, bz - mz), near = w * (1 - ramp(p.hands ? 0.5 : 0.7, p.hands ? 0.8 : 1.1, d));
      if (near > 0.01) { // wrists either side of the ball and a little behind it, along the line between the hands
        let sx = P[H] - P[L], sy = P[H + 1] - P[L + 1], z = P[H + 2] - P[L + 2]; const n = 0.125 / (Math.hypot(sx, sy, z) || 1); sx *= n; sy *= n; z *= n; const e = P[J.Chest * 3], f = P[J.Chest * 3 + 1], g = P[J.Chest * 3 + 2], q = 0.07 / (Math.hypot(bx - e, by - f, bz - g) || 1), X = bx - (bx - e) * q, Y = by - (by - f) * q, Z = bz - (bz - g) * q;
        reach(J.UpperArmL, J.ForeArmL, J.HandL, lerp(P[L], X - sx, near), lerp(P[L + 1], Y - sy, near), lerp(P[L + 2], Z - z, near), 0, -1, 0); reach(J.UpperArmR, J.ForeArmR, J.HandR, lerp(P[H], X + sx, near), lerp(P[H + 1], Y + sy, near), lerp(P[H + 2], Z + z, near), 0, -1, 0);
      }
    }
    const f = J.ForeArmL * 3, g = J.ForeArmR * 3, X = (P[L] + P[H]) / 2 + (P[L] - P[f] + P[H] - P[g]) * 0.17, Y = (P[L + 1] + P[H + 1]) / 2 + (P[L + 1] - P[f + 1] + P[H + 1] - P[g + 1]) * 0.17, Z = (P[L + 2] + P[H + 2]) / 2 + (P[L + 2] - P[f + 2] + P[H + 2] - P[g + 2]) * 0.17;
    this.palms[0] = this.x + (X * c - Z * s) * sz; this.palms[1] = Y * sz; this.palms[2] = this.z + (X * s + Z * c) * sz;
  }

  /** Keep boots on the grass: a planted foot stays where it landed in the world until the stride picks it up. */
  plant(grounded, speed, dt, c, s) {
    const sz = this.size, rest = rig.rest, slack = this.kick.live ? 0.3 : lerp(0.12, 0.2, ramp(0.5, 2, speed));
    for (let i = 0; i < 2; i++) {
      const k = this.lock[i], { thigh, shin, foot, toe } = SIDE[i], F = foot * 3, T = toe * 3, q = foot * 4, t = toe * 4, ay = rest[F + 1], ty = rest[T + 1];
      // height of the heel, the ball of the foot and the toe cap
      const X = R[q], Y = R[q + 1], Z = R[q + 2], W = R[q + 3], heel = P[F + 1] - 0.055 * 2 * (X * Y + Z * W) - ay * (1 - 2 * (X * X + Z * Z)), a = R[t], b = R[t + 1], d = R[t + 2], e = R[t + 3], tip = P[T + 1] + 0.075 * 2 * (a * b + d * e) - ty * (1 - 2 * (a * a + d * d)), low = Math.min(heel, P[T + 1] - ty, tip);
      const wx = this.x + (P[T] * c - P[T + 2] * s) * sz, wz = this.z + (P[T] * s + P[T + 2] * c) * sz; let up = low < 0 ? -low : 0;
      if (grounded && k.step > 0) { // re-place a foot that has been left behind while standing
        k.step = Math.min(1, k.step + dt / 0.17); const r = 1 - k.step * k.step * (3 - 2 * k.step); k.dx = k.fx * r; k.dz = k.fz * r; up += 0.055 * Math.sin(Math.PI * k.step); if (k.step >= 1) { k.step = 0; k.on = false; }
      } else if (grounded && low < 0.022) {
        if (!k.on) { k.on = true; k.x = wx + k.dx; k.z = wz + k.dz; }
        k.dx = k.x - wx; k.dz = k.z - wz; const l = Math.hypot(k.dx, k.dz); up = -low;
        if (l > slack) { if (speed < 1 && this.lock[1 - i].step === 0) { k.step = 0.001; k.fx = k.dx; k.fz = k.dz; } else { const r = slack / l; k.dx *= r; k.dz *= r; k.x = wx + k.dx; k.z = wz + k.dz; } }
      } else { k.on = false; k.step = 0; const r = Math.exp(-dt * (grounded ? 16 : 30)); k.dx *= r; k.dz *= r; }
      if (Math.abs(k.dx) + Math.abs(k.dz) + Math.abs(up) > 0.001) { const dx = (k.dx * c + k.dz * s) / sz, dz = (-k.dx * s + k.dz * c) / sz; reach(thigh, shin, foot, P[F] + dx, P[F + 1] + up, P[F + 2] + dz, 1, 0, 0); place(toe); }
    }
  }
}

/** Turn world rotation j towards q4 by w. */
function toward(j, w) {
  const o = j * 4, k = R[o] * q4[0] + R[o + 1] * q4[1] + R[o + 2] * q4[2] + R[o + 3] * q4[3] < 0 ? -w : w, r = 1 - w, a = R[o] * r + q4[0] * k, b = R[o + 1] * r + q4[1] * k, c = R[o + 2] * r + q4[2] * k, d = R[o + 3] * r + q4[3] * k, n = 1 / Math.sqrt(a * a + b * b + c * c + d * d);
  R[o] = a * n; R[o + 1] = b * n; R[o + 2] = c * n; R[o + 3] = d * n;
}
