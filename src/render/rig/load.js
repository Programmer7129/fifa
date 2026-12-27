// Reads player.glb into flat arrays: a 22-joint skeleton whose joints have no rest rotation, clips sampled at a fixed
// rate, and one merged geometry per hair style. It works from the bones' bind matrices, so a file that has been through
// Blender (which gives every bone its own axes) comes out the same.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import source from '../../assets/player.glb?url';

export const JOINTS = ['Hips', 'Spine', 'Chest', 'Neck', 'Head', 'ShoulderL', 'UpperArmL', 'ForeArmL', 'HandL', 'ThighL', 'ShinL', 'FootL', 'ToeL', 'ShoulderR', 'UpperArmR', 'ForeArmR', 'HandR', 'ThighR', 'ShinR', 'FootR', 'ToeR'];
export const NJ = JOINTS.length;
export const J = Object.fromEntries(JOINTS.map((n, i) => [n, i]));
export const PARENT = new Int8Array([-1, 0, 1, 2, 3, 2, 5, 6, 7, 0, 9, 10, 11, 2, 13, 14, 15, 0, 17, 18, 19]);
const SWAP = JOINTS.map((n) => (/[LR]$/.test(n) && n !== 'Chest' ? J[n.slice(0, -1) + (n.endsWith('L') ? 'R' : 'L')] : J[n]));
const FULL = 60, LONG = 30; // samples a second; clips over 1.1 s are slow ones
const key = (n) => n.replace(/[^a-z0-9]/gi, '').toLowerCase();

export const rig = { ready: false, rest: new Float32Array(NJ * 3), offset: new Float32Array(NJ * 3), clips: {}, parts: {}, geometry: new Map() };

async function bytes(url) {
  if (!url.startsWith('data:')) return (await fetch(url)).arrayBuffer(); // dev server only
  const s = atob(url.slice(url.indexOf(',') + 1)), b = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) b[i] = s.charCodeAt(i);
  return b.buffer;
}

/** The game paints its own textures, so drop the file's images: decoding them would need blob URLs. */
function stripImages(buf) {
  const v = new DataView(buf), n = v.getUint32(12, true), j = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 20, n)));
  delete j.images; delete j.textures; delete j.samplers; delete j.materials;
  for (const m of j.meshes) for (const p of m.primitives) delete p.material;
  let t = new TextEncoder().encode(JSON.stringify(j)); const pad = (4 - (t.length % 4)) % 4, rest = new Uint8Array(buf, 20 + n), out = new Uint8Array(20 + t.length + pad + rest.length), w = new DataView(out.buffer);
  out.set(new Uint8Array(buf, 0, 12)); w.setUint32(8, out.length, true); w.setUint32(12, t.length + pad, true); w.setUint32(16, 0x4e4f534a, true); out.fill(32, 20, 20 + t.length + pad); out.set(t, 20); out.set(rest, 20 + t.length + pad);
  return out.buffer;
}

export async function loadPlayer() {
  if (rig.ready) return rig;
  const gltf = await new Promise((ok, no) => bytes(source).then((b) => new GLTFLoader().parse(stripImages(b), '', ok, no), no));
  const scene = gltf.scene, meshes = []; scene.updateMatrixWorld(true);
  scene.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o); });
  const sk = meshes[0].skeleton, of = JOINTS.map((n) => sk.bones.findIndex((b) => key(b.name) === key(n)));
  const lost = JOINTS.filter((_, i) => of[i] < 0); if (lost.length) throw new Error('player.glb has no bone called ' + lost.join(', '));

  // joints at rest. glTF faces +z with the left hand at +x; the pitch wants +x forward, so (x, y, z) becomes (z, y, -x)
  const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
  of.forEach((b, i) => { m.copy(sk.boneInverses[b]).invert(); p.setFromMatrixPosition(m); rig.rest.set([p.z, p.y, -p.x], i * 3); });
  for (let i = 0; i < NJ; i++) for (let c = 0; c < 3; c++) rig.offset[i * 3 + c] = rig.rest[i * 3 + c] - (PARENT[i] < 0 ? 0 : rig.rest[PARENT[i] * 3 + c]);

  const mixer = new THREE.AnimationMixer(scene), W = new Float32Array(NJ * 4);
  for (const clip of gltf.animations) {
    const dur = clip.duration, n = Math.max(2, Math.round(dur * (dur > 1.1 ? LONG : FULL)) + 1), Q = new Float32Array(n * NJ * 4), H = new Float32Array(n * 3), act = mixer.clipAction(clip);
    act.setLoop(THREE.LoopOnce); act.clampWhenFinished = true; act.play();
    for (let f = 0; f < n; f++) {
      mixer.setTime(Math.min(dur, (f / (n - 1)) * dur)); scene.updateMatrixWorld(true);
      of.forEach((b, i) => { m.multiplyMatrices(sk.bones[b].matrixWorld, sk.boneInverses[b]).decompose(p, q, s); W.set([q.z, q.y, -q.x, q.w], i * 4); });
      p.setFromMatrixPosition(sk.bones[of[0]].matrixWorld); H.set([p.z, p.y, -p.x], f * 3);
      for (let i = 0; i < NJ; i++) {
        const o = (f * NJ + i) * 4, a = PARENT[i] * 4; let [x, y, z, w] = W.subarray(i * 4, i * 4 + 4);
        if (a >= 0) { const X = -W[a], Y = -W[a + 1], Z = -W[a + 2], V = W[a + 3]; [x, y, z, w] = [V * x + X * w + Y * z - Z * y, V * y - X * z + Y * w + Z * x, V * z + X * y - Y * x + Z * w, V * w - X * x - Y * y - Z * z]; }
        const k = f && Q[o - NJ * 4] * x + Q[o - NJ * 4 + 1] * y + Q[o - NJ * 4 + 2] * z + Q[o - NJ * 4 + 3] * w < 0 ? -1 : 1; Q[o] = x * k; Q[o + 1] = y * k; Q[o + 2] = z * k; Q[o + 3] = w * k;
      }
    }
    act.stop(); mixer.uncacheClip(clip);
    const c = { name: clip.name, n, dur, Q, H, flip: null }; c.flip = mirrored(c); c.flip.flip = c; rig.clips[clip.name] = c;
  }

  for (const o of meshes) {
    const g = o.geometry, idx = o.skeleton.bones.map((b) => Math.max(0, JOINTS.findIndex((n) => key(n) === key(b.name)))); let name = o.name; while (o.parent && !name) name = o.parent.name;
    rig.parts[key(name)] ??= []; rig.parts[key(name)].push({ g, idx });
  }
  rig.ready = true; return rig;
}

function mirrored(c) {
  const Q = new Float32Array(c.Q.length), H = c.H.slice();
  for (let f = 0; f < c.n; f++) { H[f * 3 + 2] *= -1; for (let i = 0; i < NJ; i++) { const a = (f * NJ + i) * 4, b = (f * NJ + SWAP[i]) * 4; Q[a] = -c.Q[b]; Q[a + 1] = -c.Q[b + 1]; Q[a + 2] = c.Q[b + 2]; Q[a + 3] = c.Q[b + 3]; } }
  return { name: c.name + '~', n: c.n, dur: c.dur, Q, H, flip: null };
}

export const hairStyles = () => Object.keys(rig.parts).filter((n) => n.startsWith('hair'));

/** Merged, shared geometry for a hair style (or none), with or without the keeper's sleeves and gloves. */
export function geometryFor(hair, keeper) {
  const id = `${hair}|${keeper}`; if (rig.geometry.has(id)) return rig.geometry.get(id);
  const use = ['shirt', 'shorts', 'socks', 'boots', 'skin', ...(hair ? [hair] : []), ...(keeper ? ['longsleeves', 'gloves'] : [])].flatMap((n) => rig.parts[n] ?? []);
  const nv = use.reduce((a, u) => a + u.g.attributes.position.count, 0), ni = use.reduce((a, u) => a + u.g.index.count, 0);
  const P = new Float32Array(nv * 3), N = new Int8Array(nv * 4), U = new Float32Array(nv * 2), C = new Uint8Array(nv * 4), S = new Uint8Array(nv * 4), B = new Uint8Array(nv * 4), I = new Uint16Array(ni); let v = 0, k = 0;
  for (const { g, idx } of use) {
    const a = g.attributes, n = a.position.count;
    for (let i = 0; i < n; i++) {
      const o = v + i; P[o * 3] = a.position.getZ(i); P[o * 3 + 1] = a.position.getY(i); P[o * 3 + 2] = -a.position.getX(i);
      N[o * 4] = a.normal.getZ(i) * 127; N[o * 4 + 1] = a.normal.getY(i) * 127; N[o * 4 + 2] = -a.normal.getX(i) * 127; U[o * 2] = a.uv.getX(i); U[o * 2 + 1] = a.uv.getY(i);
      const c = a.color ? 0.42 + 0.58 * a.color.getX(i) : 1; C.fill(Math.round(c * 255), o * 4, o * 4 + 3); C[o * 4 + 3] = 255; let sum = 0;
      for (let e = 0; e < 4; e++) { const w = Math.round(a.skinWeight.getComponent(i, e) * 255); S[o * 4 + e] = w ? idx[a.skinIndex.getComponent(i, e)] : 0; B[o * 4 + e] = w; sum += w; } B[o * 4] += 255 - sum;
    }
    for (let i = 0; i < g.index.count; i++) I[k++] = g.index.getX(i) + v;
    v += n;
  }
  const g = new THREE.BufferGeometry(), at = (n, a, s, norm) => g.setAttribute(n, new THREE.BufferAttribute(a, s, norm));
  at('position', P, 3); at('normal', N, 4, true); at('uv', U, 2); at('color', C, 4, true); at('skinIndex', S, 4); at('skinWeight', B, 4, true); g.setIndex(new THREE.BufferAttribute(I, 1));
  g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0.95, 0), 1.7); g.shared = true; rig.geometry.set(id, g); return g;
}
