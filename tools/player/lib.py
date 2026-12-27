"""Small math, GLB and BVH helpers for build.py. numpy only. Quaternions are xyzw, right handed, y up."""
import json, struct
import numpy as np

# ---------- quaternions (broadcast over leading axes) ----------
def qn(q): return q / np.linalg.norm(q, axis=-1, keepdims=True)
def qc(q): return q * np.array([-1., -1, -1, 1])
def qm(a, b):
    a, b = np.broadcast_arrays(a, b)
    x1, y1, z1, w1 = np.moveaxis(a, -1, 0); x2, y2, z2, w2 = np.moveaxis(b, -1, 0)
    return np.stack([w1*x2+x1*w2+y1*z2-z1*y2, w1*y2-x1*z2+y1*w2+z1*x2, w1*z2+x1*y2-y1*x2+z1*w2, w1*w2-x1*x2-y1*y2-z1*z2], -1)
def qr(q, v):
    q, v = np.asarray(q, float), np.asarray(v, float)
    u, w = q[..., :3], q[..., 3:]
    t = 2 * np.cross(u, v); return v + w * t + np.cross(u, t)
def qaxis(axis, ang):
    axis = np.asarray(axis, float); ang = np.asarray(ang, float); axis = axis / np.linalg.norm(axis, axis=-1, keepdims=True)
    s = np.broadcast_shapes(axis.shape[:-1], ang.shape); q = np.empty(s + (4,)); q[..., :3] = axis * np.sin(ang/2)[..., None]; q[..., 3] = np.cos(ang/2); return q
def qarc(a, b):
    """Shortest rotation taking direction a to direction b."""
    a = np.asarray(a, float); b = np.asarray(b, float)
    a = a / np.linalg.norm(a, axis=-1, keepdims=True); b = b / np.linalg.norm(b, axis=-1, keepdims=True)
    a, b = np.broadcast_arrays(a, b)
    q = np.concatenate([np.cross(a, b), 1 + np.sum(a*b, -1, keepdims=True)], -1)
    bad = np.linalg.norm(q, axis=-1) < 1e-6
    if np.any(bad): q[bad] = [1, 0, 0, 0]
    return qn(q)
def qmat(m):
    """3x3 (..., rows) to quaternion."""
    m = np.asarray(m, float); t = np.trace(m, axis1=-2, axis2=-1)
    xx, yy, zz = m[..., 0, 0], m[..., 1, 1], m[..., 2, 2]
    c = np.stack([
        np.stack([1+xx-yy-zz, m[..., 0, 1]+m[..., 1, 0], m[..., 0, 2]+m[..., 2, 0], m[..., 2, 1]-m[..., 1, 2]], -1),
        np.stack([m[..., 0, 1]+m[..., 1, 0], 1-xx+yy-zz, m[..., 1, 2]+m[..., 2, 1], m[..., 0, 2]-m[..., 2, 0]], -1),
        np.stack([m[..., 0, 2]+m[..., 2, 0], m[..., 1, 2]+m[..., 2, 1], 1-xx-yy+zz, m[..., 1, 0]-m[..., 0, 1]], -1),
        np.stack([m[..., 2, 1]-m[..., 1, 2], m[..., 0, 2]-m[..., 2, 0], m[..., 1, 0]-m[..., 0, 1], 1+t], -1)], -2)
    k = np.argmax(np.stack([xx, yy, zz, t], -1), -1)
    return qn(np.take_along_axis(c, k[..., None, None].repeat(4, -1), -2)[..., 0, :])
def qtomat(q):
    x, y, z, w = np.moveaxis(qn(q), -1, 0)
    return np.stack([np.stack([1-2*(y*y+z*z), 2*(x*y-z*w), 2*(x*z+y*w)], -1), np.stack([2*(x*y+z*w), 1-2*(x*x+z*z), 2*(y*z-x*w)], -1), np.stack([2*(x*z-y*w), 2*(y*z+x*w), 1-2*(x*x+y*y)], -1)], -2)
def qlerp(a, b, t):
    """Normalised lerp, shortest path."""
    a, b = np.broadcast_arrays(a, b); t = np.asarray(t, float); t = t.reshape(t.shape + (1,) * (a.ndim - t.ndim))
    s = np.where(np.sum(a*b, -1, keepdims=True) < 0, -1., 1.)
    return qn(a * (1-t) + b * s * t)
def qlog(q):
    """Rotation vector (axis * angle), shortest."""
    q = np.where(q[..., 3:] < 0, -q, q); s = np.linalg.norm(q[..., :3], axis=-1, keepdims=True)
    return q[..., :3] * np.where(s < 1e-8, 2., 2*np.arctan2(s, q[..., 3:]) / np.maximum(s, 1e-12))
def qexp(v):
    a = np.linalg.norm(v, axis=-1, keepdims=True)
    return np.concatenate([v * np.where(a < 1e-8, .5, np.sin(a/2) / np.maximum(a, 1e-12)), np.cos(a/2)], -1)
def unflip(q):
    """Keep neighbouring keys on the same side of the 4-sphere (axis 0 is time)."""
    q = q.copy()
    for i in range(1, len(q)):
        q[i] *= np.where(np.sum(q[i]*q[i-1], -1, keepdims=True) < 0, -1., 1.)
    return q

# ---------- BVH ----------
class BVH:
    def __init__(self, path):
        tok = open(path).read().split(); i = 0; self.names, self.parent, off, self.ch = [], [], [], []; stack = []; cur = -1; end = False
        while tok[i] != 'MOTION':
            t = tok[i]
            if t in ('ROOT', 'JOINT'): self.names.append(tok[i+1]); self.parent.append(cur); off.append(None); self.ch.append([]); new = len(self.names)-1; i += 2; continue
            if t == 'End': end = True; i += 2; continue
            if t == '{': stack.append(cur); cur = cur if end else new; i += 1; continue
            if t == '}': cur = stack.pop(); end = False; i += 1; continue
            if t == 'OFFSET':
                if not end: off[cur] = [float(x) for x in tok[i+1:i+4]]
                i += 4; continue
            if t == 'CHANNELS': n = int(tok[i+1]); self.ch[cur] = tok[i+2:i+2+n]; i += 2+n; continue
            i += 1
        n = int(tok[i+2]); self.dt = float(tok[i+5]); d = np.array(tok[i+6:], float).reshape(n, -1)
        self.off = np.array(off); J = len(self.names); loc = np.zeros((n, J, 4)); loc[..., 3] = 1; self.root = np.zeros((n, 3)); c = 0
        for j in range(J):
            for ch in self.ch[j]:
                v = d[:, c]; c += 1
                if ch.endswith('position'): self.root[:, 'XYZ'.index(ch[0])] = v
                else: loc[:, j] = qm(loc[:, j], qaxis(np.eye(3)['XYZ'.index(ch[0])], np.radians(v)))
        self.rot = np.zeros_like(loc); self.pos = np.zeros((n, J, 3)); rest = np.zeros((J, 3))
        for j in range(J):
            p = self.parent[j]
            if p < 0: self.rot[:, j] = loc[:, j]; self.pos[:, j] = self.root
            else: self.rot[:, j] = qm(self.rot[:, p], loc[:, j]); self.pos[:, j] = self.pos[:, p] + qr(self.rot[:, p], self.off[j]); rest[j] = rest[p] + self.off[j]
        self.rest = rest; self.id = {k: j for j, k in enumerate(self.names)}

# ---------- GLB reading ----------
CT = {5120: 'i1', 5121: 'u1', 5122: 'i2', 5123: 'u2', 5125: 'u4', 5126: 'f4'}; NC = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4, 'MAT4': 16}
class GLB:
    def __init__(self, path):
        d = open(path, 'rb').read(); n = struct.unpack('<I', d[12:16])[0]; self.j = json.loads(d[20:20+n]); self.bin = d[28+n:]
        N = self.j['nodes']; self.par = [-1]*len(N)
        for i, k in enumerate(N):
            for c in k.get('children', []): self.par[c] = i
        self.name = {k.get('name'): i for i, k in enumerate(N)}
        self.T = np.array([k.get('translation', [0, 0, 0]) for k in N], float); self.R = np.array([k.get('rotation', [0, 0, 0, 1]) for k in N], float); self.S = np.array([k.get('scale', [1, 1, 1]) for k in N], float)
        self.clips = {a['name']: a for a in self.j.get('animations', [])}
    def acc(self, i):
        a = self.j['accessors'][i]; v = self.j['bufferViews'][a['bufferView']]; t = np.dtype('<'+CT[a['componentType']]); c = NC[a['type']]
        o = v.get('byteOffset', 0) + a.get('byteOffset', 0); st = v.get('byteStride') or t.itemsize*c
        if st == t.itemsize*c: return np.frombuffer(self.bin, t, a['count']*c, o).reshape(a['count'], c)
        return np.stack([np.frombuffer(self.bin, t, c, o+k*st) for k in range(a['count'])])
    def fk(self, T, R):
        """World rotation and position for (frames, nodes) local transforms. Uniform scale only."""
        n = R.shape[1]; W = np.zeros_like(R); P = np.zeros_like(T); S = np.ones(n); done = set()
        def go(i):
            if i in done: return
            p = self.par[i]
            if p < 0: W[:, i] = R[:, i]; P[:, i] = T[:, i]; S[i] = self.S[i][0]
            else: go(p); W[:, i] = qm(W[:, p], R[:, i]); P[:, i] = P[:, p] + qr(W[:, p], T[:, i]*S[p]); S[i] = S[p]*self.S[i][0]
            done.add(i)
        for i in range(n): go(i)
        return W, P
    def rest(self):
        W, P = self.fk(self.T[None], self.R[None]); return W[0], P[0]
    def clip(self, name, fps=60):
        a = self.clips[name]; end = max(self.j['accessors'][s['input']]['max'][0] for s in a['samplers']); n = int(round(end*fps))+1; t = np.arange(n)/fps
        T = np.repeat(self.T[None], n, 0); R = np.repeat(self.R[None], n, 0)
        for c in a['channels']:
            s = a['samplers'][c['sampler']]; k = self.acc(s['input'])[:, 0].astype(float); v = self.acc(s['output']).astype(float); node = c['target']['node']; path = c['target']['path']
            if s.get('interpolation') == 'CUBICSPLINE': v = v.reshape(len(k), 3, -1)[:, 1]
            if path == 'scale': continue
            i = np.clip(np.searchsorted(k, t, 'right')-1, 0, max(0, len(k)-2)); i1 = np.minimum(i+1, len(k)-1); f = np.clip((t-k[i])/np.maximum(k[i1]-k[i], 1e-9), 0, 1)
            if s.get('interpolation') == 'STEP': f = f*0
            if path == 'translation': T[:, node] = v[i]*(1-f[:, None]) + v[i1]*f[:, None]
            else: R[:, node] = qlerp(v[i], v[i1], f)
        return self.fk(T, R)
