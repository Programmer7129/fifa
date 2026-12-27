// Pose arithmetic on flat arrays, no allocation. A pose is 21 local quaternions (x y z w) followed by the hip position.
import { NJ, PARENT, rig } from './load.js';

export const SIZE = NJ * 4 + 3, HX = NJ * 4;
export const newPose = () => { const p = new Float32Array(SIZE); for (let i = 0; i < NJ; i++) p[i * 4 + 3] = 1; return p; };

/** Blend a clip sample into a pose. at: 0..1 through the clip. mask: per-joint weights; the hip position uses the Hips weight. */
export function blend(out, clip, at, w = 1, mask = null) {
  if (w <= 0.001) return;
  const f = (at < 0 ? 0 : at > 1 ? 1 : at) * (clip.n - 1), i0 = Math.min(clip.n - 2, f | 0), u = f - i0, v = 1 - u, Q = clip.Q, H = clip.H; let a = i0 * NJ * 4, b = a + NJ * 4;
  for (let j = 0; j < NJ; j++, a += 4, b += 4) {
    const k = mask ? w * mask[j] : w; if (k <= 0.001) continue;
    let x = Q[a] * v + Q[b] * u, y = Q[a + 1] * v + Q[b + 1] * u, z = Q[a + 2] * v + Q[b + 2] * u, q = Q[a + 3] * v + Q[b + 3] * u; const o = j * 4;
    if (k < 0.999) { const s = x * out[o] + y * out[o + 1] + z * out[o + 2] + q * out[o + 3] < 0 ? -k : k, r = 1 - k; x = x * s + out[o] * r; y = y * s + out[o + 1] * r; z = z * s + out[o + 2] * r; q = q * s + out[o + 3] * r; }
    const n = 1 / Math.sqrt(x * x + y * y + z * z + q * q); out[o] = x * n; out[o + 1] = y * n; out[o + 2] = z * n; out[o + 3] = q * n;
  }
  const k = mask ? w * mask[0] : w; a = i0 * 3; if (k > 0.001) for (let c = 0; c < 3; c++) out[HX + c] += (H[a + c] * v + H[a + 3 + c] * u - out[HX + c]) * k;
}
export const blendLoop = (out, clip, t, w, mask) => blend(out, clip, t - Math.floor(t), w, mask);

/** Pre-multiply joint j's local rotation by an axis-angle given in its parent's frame. */
export function rotate(p, j, ax, ay, az, ang) {
  const s = Math.sin(ang / 2), X = ax * s, Y = ay * s, Z = az * s, W = Math.cos(ang / 2), o = j * 4, x = p[o], y = p[o + 1], z = p[o + 2], w = p[o + 3];
  p[o] = W * x + X * w + Y * z - Z * y; p[o + 1] = W * y - X * z + Y * w + Z * x; p[o + 2] = W * z + X * y - Y * x + Z * w; p[o + 3] = W * w - X * x - Y * y - Z * z;
}

// forward kinematics: world rotations and joint positions, in model space
export const R = new Float64Array(NJ * 4), P = new Float64Array(NJ * 3);
export function mulq(A, a, B, b, C, c) { const X = A[a], Y = A[a + 1], Z = A[a + 2], W = A[a + 3], x = B[b], y = B[b + 1], z = B[b + 2], w = B[b + 3]; C[c] = W * x + X * w + Y * z - Z * y; C[c + 1] = W * y - X * z + Y * w + Z * x; C[c + 2] = W * z + X * y - Y * x + Z * w; C[c + 3] = W * w - X * x - Y * y - Z * z; }
/** out[c] = pos + rotate(q, offset of joint j) */
function place(j) {
  const a = PARENT[j], q = a * 4, X = R[q], Y = R[q + 1], Z = R[q + 2], W = R[q + 3], o = j * 3, x = rig.offset[o], y = rig.offset[o + 1], z = rig.offset[o + 2];
  const tx = 2 * (Y * z - Z * y), ty = 2 * (Z * x - X * z), tz = 2 * (X * y - Y * x);
  P[o] = P[a * 3] + x + W * tx + Y * tz - Z * ty; P[o + 1] = P[a * 3 + 1] + y + W * ty + Z * tx - X * tz; P[o + 2] = P[a * 3 + 2] + z + W * tz + X * ty - Y * tx;
}
export function solve(p) { for (let c = 0; c < 4; c++) R[c] = p[c]; for (let c = 0; c < 3; c++) P[c] = p[HX + c]; for (let j = 1; j < NJ; j++) { mulq(R, PARENT[j] * 4, p, j * 4, R, j * 4); place(j); } }
/** Recompute the joints below j (indices j+1..end) after R[j] changed. */
export function solveBelow(p, from, to) { for (let j = from; j <= to; j++) { mulq(R, PARENT[j] * 4, p, j * 4, R, j * 4); place(j); } }

const T = new Float64Array(4);
/** Multiply world rotation j on the left by the shortest rotation taking a to b (both any length). */
function swing(j, ax, ay, az, bx, by, bz) {
  const l = Math.sqrt((ax * ax + ay * ay + az * az) * (bx * bx + by * by + bz * bz)); T[0] = ay * bz - az * by; T[1] = az * bx - ax * bz; T[2] = ax * by - ay * bx; T[3] = l + ax * bx + ay * by + az * bz;
  const n = 1 / Math.sqrt(T[0] * T[0] + T[1] * T[1] + T[2] * T[2] + T[3] * T[3] || 1); T[0] *= n; T[1] *= n; T[2] *= n; T[3] *= n; mulq(T, 0, R, j * 4, R, j * 4);
}
/** Two-bone solve: move the end of the limb a-b-c to (x, y, z), keeping the joint b in the plane it already bends in. pole: what to bend towards when straight. */
export function reach(a, b, c, x, y, z, px, py, pz) {
  const A = a * 3, B = b * 3, C = c * 3, ax = P[A], ay = P[A + 1], az = P[A + 2], bx = P[B] - ax, by = P[B + 1] - ay, bz = P[B + 2] - az, cx = P[C] - P[B], cy = P[C + 1] - P[B + 1], cz = P[C + 2] - P[B + 2];
  const l1 = Math.sqrt(bx * bx + by * by + bz * bz), l2 = Math.sqrt(cx * cx + cy * cy + cz * cz); let dx = x - ax, dy = y - ay, dz = z - az; const D = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-6, d = Math.min(Math.max(D, 0.2), (l1 + l2) * 0.998); dx /= D; dy /= D; dz /= D;
  let kx = bx - (bx + cx) / 2, ky = by - (by + cy) / 2, kz = bz - (bz + cz) / 2; const k = Math.sqrt(kx * kx + ky * ky + kz * kz), e = Math.max(0, 0.05 - k); kx += px * e; ky += py * e; kz += pz * e;
  const t = kx * dx + ky * dy + kz * dz; kx -= dx * t; ky -= dy * t; kz -= dz * t; const n = 1 / (Math.sqrt(kx * kx + ky * ky + kz * kz) || 1), ca = Math.min(1, Math.max(-1, (l1 * l1 + d * d - l2 * l2) / (2 * l1 * d))), sa = Math.sqrt(1 - ca * ca);
  const ux = dx * ca * l1 + kx * n * sa * l1, uy = dy * ca * l1 + ky * n * sa * l1, uz = dz * ca * l1 + kz * n * sa * l1, ex = dx * d, ey = dy * d, ez = dz * d;
  swing(a, bx, by, bz, ux, uy, uz); swing(b, cx, cy, cz, ex - ux, ey - uy, ez - uz); P[B] = ax + ux; P[B + 1] = ay + uy; P[B + 2] = az + uz; P[C] = ax + ex; P[C + 1] = ay + ey; P[C + 2] = az + ez;
}
export { place };

/** Skinning matrices (column major): rotation, then position minus the rotated rest position. */
export function writeMatrices(M) {
  const rest = rig.rest;
  for (let j = 0; j < NJ; j++) {
    const q = j * 4, x = R[q], y = R[q + 1], z = R[q + 2], w = R[q + 3], o = j * 16, r = j * 3, a = rest[r], b = rest[r + 1], c = rest[r + 2];
    const m0 = 1 - 2 * (y * y + z * z), m1 = 2 * (x * y + z * w), m2 = 2 * (x * z - y * w), m4 = 2 * (x * y - z * w), m5 = 1 - 2 * (x * x + z * z), m6 = 2 * (y * z + x * w), m8 = 2 * (x * z + y * w), m9 = 2 * (y * z - x * w), m10 = 1 - 2 * (x * x + y * y);
    M[o] = m0; M[o + 1] = m1; M[o + 2] = m2; M[o + 3] = 0; M[o + 4] = m4; M[o + 5] = m5; M[o + 6] = m6; M[o + 7] = 0; M[o + 8] = m8; M[o + 9] = m9; M[o + 10] = m10; M[o + 11] = 0;
    M[o + 12] = P[r] - (m0 * a + m4 * b + m8 * c); M[o + 13] = P[r + 1] - (m1 * a + m5 * b + m9 * c); M[o + 14] = P[r + 2] - (m2 * a + m6 * b + m10 * c); M[o + 15] = 1;
  }
}
