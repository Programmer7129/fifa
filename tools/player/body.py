"""Builds the footballer mesh: MakeHuman base body for skin, clothing grown from the body surface, boots lofted, hair from the scalp.
Needs the `bpy` module (pip install bpy) for bisecting, decimating and ray casts. Every part is a dict of arrays that share one UV atlas."""
import numpy as np, bpy, bmesh
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from skeleton import *

MAPW = {'root': 'Hips', 'pelvis': 'Hips', 'spine05': 'Hips', 'spine04': 'Spine', 'spine03': 'Spine', 'spine02': 'Chest', 'spine01': 'Chest', 'breast': 'Chest', 'clavicle': 'Shoulder', 'shoulder01': 'Shoulder',
        'upperarm': 'UpperArm', 'lowerarm': 'ForeArm', 'wrist': 'Hand', 'metacarpal': 'Hand', 'finger': 'Hand', 'upperleg': 'Thigh', 'lowerleg': 'Shin', 'foot': 'Foot', 'toe': 'Toe', 'neck': 'Neck'}

# atlas rectangles in pixels of a 512 x 512 sheet: x, y (from the top), w, h
ATLAS = {'torso': (0, 0, 512, 256), 'sleeveL': (0, 256, 128, 96), 'sleeveR': (128, 256, 128, 96), 'shortsL': (256, 256, 128, 96), 'shortsR': (384, 256, 128, 96), 'sock': (0, 352, 128, 64), 'boot': (128, 352, 128, 64),
         'face': (256, 352, 128, 160), 'skin': (384, 352, 64, 64), 'hair': (448, 352, 64, 64), 'glove': (384, 416, 64, 64), 'long': (448, 416, 64, 64), 'collar': (0, 416, 128, 32)}
def uvrect(name, u, v):
    """u, v in 0..1 inside the rectangle (v = 0 at its top) to glTF uv (origin top left), kept a texel inside."""
    x, y, w, h = ATLAS[name]; m = 0 if name == 'torso' else 1.5
    return np.stack([(x + m + np.asarray(u)*(w-2*m))/512, (y + 1 + np.asarray(v)*(h-2))/512], -1)

def smooth(a, b, x): t = np.clip((x-a)/(b-a), 0, 1); return t*t*(3-2*t)

# ---------- mesh helpers ----------
def to_bm(V, F):
    bm = bmesh.new(); vs = [bm.verts.new(v) for v in V.tolist()]; bm.verts.ensure_lookup_table()
    for f in F:
        try: bm.faces.new([vs[i] for i in f])
        except ValueError: pass
    for v in [v for v in bm.verts if not v.link_faces]: bm.verts.remove(v)
    return bm
def from_bm(bm):
    bm.verts.index_update(); return np.array([v.co[:] for v in bm.verts]), [[v.index for v in f.verts] for f in bm.faces]
def cut(V, F, point, normal, where=None, drop=True):
    """Slice by a plane and drop what lies on the side the normal points to (or keep it, for a clean seam). where(face centre) limits it to part of the mesh."""
    bm = to_bm(V, F); fs = [f for f in bm.faces if where is None or where(np.array(f.calc_center_median()))]
    geom = list({e for f in fs for e in f.edges}) + list({v for f in fs for v in f.verts}) + fs; n = Vector(normal).normalized(); p = Vector(point)
    bmesh.ops.bisect_plane(bm, geom=geom, plane_co=p, plane_no=n, dist=1e-6)
    kill = [] if not drop else [f for f in bm.faces if (f.calc_center_median()-p).dot(n) > 0 and (where is None or where(np.array(f.calc_center_median())))]
    bmesh.ops.delete(bm, geom=kill, context='FACES')
    for v in [v for v in bm.verts if not v.link_faces]: bm.verts.remove(v)
    r = from_bm(bm); bm.free(); return r
def compact(V, F):
    u = np.unique(np.concatenate([np.ravel(f) for f in F])); m = -np.ones(len(V), int); m[u] = np.arange(len(u)); return V[u], [[int(m[i]) for i in f] for f in F]
def neighbours(F, n):
    e = np.concatenate([np.stack([f, np.roll(f, -1)], 1) for f in F]); e = np.concatenate([e, e[:, ::-1]]); e = np.unique(e, axis=0); return e
def boundary(F, n):
    from collections import Counter
    c = Counter(); 
    for f in F:
        for a, b in zip(f, f[1:]+f[:1]): c[(min(a, b), max(a, b))] += 1
    e = np.array([k for k, v in c.items() if v == 1]).reshape(-1, 2); b = np.zeros(n, bool); b[e.ravel()] = True; return b, np.concatenate([e, e[:, ::-1]])
def relax(V, F, n=10, k=.5, edge=True):
    E = neighbours(F, len(V)); b, be = boundary(F, len(V)); V = V.copy()
    for _ in range(n):
        s = np.zeros_like(V); c = np.zeros(len(V)); np.add.at(s, E[:, 0], V[E[:, 1]]); np.add.at(c, E[:, 0], 1); m = s/np.maximum(c, 1)[:, None]
        if len(be): s = np.zeros_like(V); c = np.zeros(len(V)); np.add.at(s, be[:, 0], V[be[:, 1]]); np.add.at(c, be[:, 0], 1); m[b] = (s/np.maximum(c, 1)[:, None])[b] if edge else V[b]
        V += (m-V)*k
    return V
def tris(F): return np.array([[f[0], f[i], f[i+1]] for f in F for i in range(1, len(f)-1)], int)
def normals(V, T):
    fn = np.cross(V[T[:, 1]]-V[T[:, 0]], V[T[:, 2]]-V[T[:, 0]]); N = np.zeros_like(V)
    for k in range(3): np.add.at(N, T[:, k], fn)
    return N/np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-12)
def decimate(V, F, target):
    """Quadric edge collapse in Blender, x-symmetric."""
    me = bpy.data.meshes.new('d'); me.from_pydata(V.tolist(), [], [list(f) for f in F]); ob = bpy.data.objects.new('d', me); bpy.context.scene.collection.objects.link(ob)
    n = len(tris(F)); m = ob.modifiers.new('d', 'DECIMATE'); m.ratio = min(1, target/n); m.use_collapse_triangulate = True; m.use_symmetry = True; m.symmetry_axis = 'X'
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh(); V2 = np.array([v.co[:] for v in ev.vertices]); F2 = [list(p.vertices) for p in ev.polygons]
    bpy.data.objects.remove(ob); return V2, F2

class Builder:
    def __init__(self, body, sk):
        self.b, self.sk = body, sk; V = body.V; self.F = body.faces; n = len(V); Wt = np.zeros((n, NJ))
        for bone, l in body.w.items():
            base, s = (bone.split('.') + [''])[:2]; k = next((m for p, m in MAPW.items() if base.startswith(p)), 'Head'); j = ID[k + ('.' + s if k + '.L' in ID else '')]
            for i, w in l: Wt[int(i), j] += w
        self.Wt = Wt/np.maximum(Wt.sum(1, keepdims=True), 1e-9); self.V = self.curl_fingers(V)
        used, self.F0 = compact(self.V, self.F); u = np.unique(np.concatenate([np.ravel(f) for f in self.F])); self.V0 = used; self.W0 = self.Wt[u]; self.T0 = tris(self.F0); self.N0 = normals(self.V0, self.T0)
        self.tree = BVHTree.FromPolygons(self.V0.tolist(), self.T0.tolist())

    def curl_fingers(self, V):
        V = V.copy(); R = self.b.sk
        for s in 'LR':
            wr = self.b.at('wrist.'+s); idx = self.b.at('finger2-1.'+s); pk = self.b.at('finger5-1.'+s); palm = np.cross(idx-wr, pk-wr); palm /= np.linalg.norm(palm)
            thumb = self.b.at('finger1-3.'+s, 'tail'); palm *= np.sign((thumb-(idx+wr)/2) @ palm)  # the thumb sits on the palm side
            new = V.copy(); acc = np.zeros(len(V)); out = np.zeros_like(V)
            for f, ang in ((1, (6, 14, 12)), (2, (20, 30, 18)), (3, (26, 34, 20)), (4, (30, 36, 22)), (5, (32, 38, 24))):
                M = np.eye(3); t = np.zeros(3)
                for k in (1, 2, 3):
                    bn = f'finger{f}-{k}.{s}'; h, e = self.b.at(bn), self.b.at(bn, 'tail'); ax = np.cross(e-h, palm); q = qaxis(ax, np.radians(ang[k-1])); m = qtomat(q)
                    t = t + M @ (h - m @ h); M = M @ m
                    for i, w in self.b.w[bn]: out[int(i)] += w*(M @ V[int(i)] + t); acc[int(i)] += w
            g = acc > 0; a = np.minimum(acc[g], 1)[:, None]; new[g] = V[g]*(1-a) + out[g]/acc[g][:, None]*a; V = new
        return V

    def weights(self, P, clean=None):
        """Skin weights for any point, read off the nearest place on the body."""
        out = np.zeros((len(P), NJ))
        for i, p in enumerate(P):
            loc, nrm, f, d = self.tree.find_nearest(Vector(p)); a, b, c = self.T0[f]; A, B, C = self.V0[a], self.V0[b], self.V0[c]; L = np.array(loc)
            n = np.cross(B-A, C-A); ar = n @ n; u = np.clip(np.cross(C-B, L-B) @ n/ar, 0, 1); v = np.clip(np.cross(A-C, L-C) @ n/ar, 0, 1); w = np.clip(1-u-v, 0, 1)
            out[i] = self.W0[a]*u + self.W0[b]*v + self.W0[c]*w
        return out/np.maximum(out.sum(1, keepdims=True), 1e-9)
    def spread(self, W, T, n=3):
        """Blur weights over the surface: cloth bends more softly than skin."""
        E = neighbours(T.tolist(), len(W))
        for _ in range(n): s = np.zeros_like(W); c = np.zeros(len(W)); np.add.at(s, E[:, 0], W[E[:, 1]]); np.add.at(c, E[:, 0], 1); W = W*.5 + s/np.maximum(c, 1)[:, None]*.5
        return W

    def ring(self, c, axis, up, n=48, far=.5):
        """Distances from a point on a limb's axis out to the skin, all the way round."""
        axis = np.array(axis, float)/np.linalg.norm(axis); u = np.cross(up, axis); u /= np.linalg.norm(u); w = np.cross(axis, u); out = []
        for k in range(n):
            a = 2*np.pi*k/n; d = u*np.cos(a) + w*np.sin(a); h = self.tree.ray_cast(Vector(np.array(c)), Vector(d), far); out.append(h[3] if h[3] else np.nan)
        return np.array(out), u, w

    # ---------- parts ----------
    def limb(self, a, b): A, B = self.sk.P[ID[a]], self.sk.P[ID[b]]; return A, B, lambda P: ((P-A) @ (B-A))/((B-A) @ (B-A))
    def select(self, f): c = np.array([self.V0[q].mean(0) for q in self.F0]); w = np.array([self.W0[q].mean(0) for q in self.F0]); k = f(c, w); return compact(self.V0, [q for q, m in zip(self.F0, k) if m])
    def arm_w(self, w): return w[:, [ID[x+s] for x in ('UpperArm', 'ForeArm', 'Hand') for s in ('.L', '.R')]].sum(1)

    def shirt(self, long=False):
        HEM = 1.0; ARM = .70
        V, F = self.select(lambda c, w: (c[:, 1] > HEM-.05) & (c[:, 1] < 1.62) & (w[:, ID['Head']] < .5))
        for s, x in (('.L', 1), ('.R', -1)):
            A, B, t = self.limb('UpperArm'+s, 'ForeArm'+s); V, F = cut(V, F, A+(B-A)*ARM, B-A, lambda c, x=x: c[0]*x > .2 and t(c) > .1)
        V, F = cut(V, F, [0, HEM, 0], [0, -1, 0], lambda c: abs(c[0]) < .3 or c[1] > 1.2)
        V, F = cut(V, F, [0, 1.532, 0], [0, 1, .42], lambda c: abs(c[0]) < .14)
        keep = np.array([V[f].mean(0) for f in F]); F = [f for f, c in zip(F, keep) if not (c[1] < 1.0 and abs(c[0]) > .3)]; V, F = compact(V, F)
        V = relax(self.flat_chest(V, F), F, 26); N = normals(V, tris(F)); W = self.weights(V); arm = self.arm_w(W)
        # let the cloth hang from the chest and shoulder blades instead of following the waist
        ys = np.linspace(.9, 1.42, 40); R = []; Z = []
        for y in ys:
            r, u, w = self.ring([0, y, -.01], [0, 1, 0], [0, 0, 1], 72); r = np.where(np.isnan(r) | (r > .21), .2, r); R.append(r); Z.append((u, w))
        R = np.array(R); D = R.copy()
        for i in range(len(ys)-2, -1, -1): D[i] = np.maximum(R[i], D[i+1] - .13*(ys[i+1]-ys[i]))
        for _ in range(6): D = (np.roll(D, 1, 1) + D*2 + np.roll(D, -1, 1))/4
        u, w = Z[0]; P = V - [0, 0, -.01]; th = np.arctan2(P @ w, P @ u) % (2*np.pi); fy = np.clip((V[:, 1]-ys[0])/(ys[1]-ys[0]), 0, len(ys)-1.001); iy = fy.astype(int); fy -= iy; fx = th/(2*np.pi)*72; ix = fx.astype(int) % 72; fx -= np.floor(fx); jx = (ix+1) % 72
        d = (D[iy, ix]*(1-fx)+D[iy, jx]*fx)*(1-fy) + (D[iy+1, ix]*(1-fx)+D[iy+1, jx]*fx)*fy
        low = 1-smooth(1.2, 1.36, V[:, 1]); low *= 1-smooth(.05, .3, arm); ease = .014 + .016*smooth(1.25, .9, V[:, 1])
        rad = np.stack([P @ u, P @ w], 1); r0 = np.maximum(np.linalg.norm(rad, axis=1), 1e-6); target = d + ease + .004*np.sin(th*5+V[:, 1]*23)*smooth(1.2, .95, V[:, 1]); hang = V + (u*(rad[:, :1]/r0[:, None]) + w*(rad[:, 1:]/r0[:, None]))*(np.maximum(target, r0+.008)-r0)[:, None]
        puff = V + N*(.015 + .004*arm + .006*smooth(1.40, 1.48, V[:, 1])*smooth(.0, -.05, V[:, 2]))[:, None]
        for s in ('.L', '.R'):  # the sleeve opens towards the cuff
            A, B, t = self.limb('UpperArm'+s, 'ForeArm'+s); q = t(V); on = (W[:, [ID['UpperArm'+s], ID['ForeArm'+s]]].sum(1)); c = A+(B-A)*np.clip(q, 0, 1)[:, None]; o = V-c; o /= np.maximum(np.linalg.norm(o, axis=1, keepdims=True), 1e-6); puff += o*(.016*smooth(.15, .7, q)*on)[:, None]
        V = puff*(1-low)[:, None] + hang*low[:, None]; V = relax(V, F, 3, .4)
        _, be = boundary(F, len(V)); nxt = {}; loop = [i for i in np.unique(be) if V[i, 1] < HEM+.06 and abs(V[i, 0]) < .3]; loop = np.array(sorted(loop, key=lambda i: np.arctan2(V[i, 0], V[i, 2]+.01))); m = len(loop); prev = loop
        for k, y in enumerate((.972, .944, .916, .888, .866)):
            q = V[loop]*[1, 0, 1] + [0, y, 0]; o = q - [0, y, -.01]; a = np.arctan2(o[:, 0], o[:, 2]); q += o*(.010 + .012*(k+1) + .012*np.sin(a*7)*(k+1)/5)[:, None]; o = q - [0, y, -.01]; o[:, 1] = 0; r = np.linalg.norm(o, axis=1); o /= r[:, None]
            skin = np.array([(lambda h: .5-h[3] if h[3] else 0)(self.tree.ray_cast(Vector(np.array([0, y, -.01])+d*.5), Vector(-d), .5)) for d in o]); over = .021 + .040*smooth(.05, .75, np.array((.986-y)/.434))  # clear of the shorts
            q += o*np.maximum(skin+over-r, 0)[:, None]; q[:, 1] += .012*np.cos(a)*(k/4); base = len(V); V = np.concatenate([V, q]); new = np.arange(base, base+m)
            F = F + [[int(prev[i]), int(new[i]), int(new[(i+1) % m]), int(prev[(i+1) % m])] for i in range(m)]; prev = new
        V = relax(V, F, 2, .3)
        V2, F2 = decimate(V, F, 1560)
        for s in ('.L', '.R'): p, n = self.armhole(s); V2, F2 = cut(V2, F2, p, n, lambda c, s=s: self.near_arm(c, s), drop=False)
        T = tris(F2); N = self.hinormals(V, F, V2); W = self.weights(V2); W = self.spread(W, T, 3)
        # below the waistband the cloth goes exactly where the shorts under it go
        sv, st, _, sw = self.shorts(); tree = BVHTree.FromPolygons(sv.tolist(), st.tolist())
        for i in np.flatnonzero(V2[:, 1] < 1.06):
            loc, _, f, _ = tree.find_nearest(Vector(V2[i])); a, b, c = st[f]; A, B, C = sv[a], sv[b], sv[c]; L = np.array(loc); n = np.cross(B-A, C-A); u = np.clip(np.cross(C-B, L-B) @ n/(n @ n), 0, 1); v = np.clip(np.cross(A-C, L-C) @ n/(n @ n), 0, 1); w = max(1-u-v, 0); q = (sw[a]*u+sw[b]*v+sw[c]*w)/(u+v+w); k = smooth(1.06, 1.0, V2[i, 1]); W[i] = W[i]*(1-k)+q*k
        return V2, T, N, W
    def flat_chest(self, V, F):
        """Cloth bridges the small dense detail on the chest: refit a smooth surface over it."""
        V = V.copy(); E = neighbours(F, len(V)); L = np.zeros(len(V)); c = np.zeros(len(V)); np.add.at(L, E[:, 0], np.linalg.norm(V[E[:, 0]]-V[E[:, 1]], axis=1)); np.add.at(c, E[:, 0], 1); L /= np.maximum(c, 1)
        for x in (1, -1):
            on = np.flatnonzero((V[:, 0]*x > .04) & (V[:, 0]*x < .17) & (V[:, 1] > 1.2) & (V[:, 1] < 1.45) & (V[:, 2] > .05)); o = V[on[L[on].argmin()]]; d = V[:, :2]-o[:2]; r = np.linalg.norm(d, axis=1); front = V[:, 2] > .02; Q = lambda d: np.stack([np.ones(len(d)), d[:, 0], d[:, 1], d[:, 0]**2, d[:, 1]**2, d[:, 0]*d[:, 1]], 1)
            ring = front & (r > .038) & (r < .075); k, *_ = np.linalg.lstsq(Q(d[ring]), V[ring, 2], rcond=None); w = smooth(.060, .035, r)*front; V[:, 2] = V[:, 2]*(1-w)+(Q(d) @ k)*w
        return V
    def armhole(self, s): x = 1 if s == '.L' else -1; return np.array([.198*x, 1.45, 0]), np.array([.92*x, -.39, 0])
    def near_arm(self, c, s):
        A, B, t = self.limb('UpperArm'+s, 'ForeArm'+s); q = t(np.array(c)); return np.linalg.norm(c-(A+(B-A)*np.clip(q, 0, 1)[..., None]), axis=-1) < .12 if np.ndim(q) else np.linalg.norm(c-(A+(B-A)*np.clip(q, 0, 1))) < .12

    def hinormals(self, V, F, P):
        T = tris(F); N = normals(V, T); t = BVHTree.FromPolygons(V.tolist(), T.tolist()); out = []
        for p in P:
            loc, _, f, _ = t.find_nearest(Vector(p)); a, b, c = T[f]; L = np.array(loc); A, B, C = V[a], V[b], V[c]; n = np.cross(B-A, C-A); ar = max(n @ n, 1e-18)
            u = np.cross(C-B, L-B) @ n/ar; v = np.cross(A-C, L-C) @ n/ar; out.append(N[a]*u + N[b]*v + N[c]*(1-u-v))
        out = np.array(out); return out/np.maximum(np.linalg.norm(out, axis=1, keepdims=True), 1e-9)

    def shorts(self):
        TOP = 1.03; END = .80
        V, F = self.select(lambda c, w: (c[:, 1] < TOP+.05) & (c[:, 1] > .45) & (np.abs(c[:, 0]) < .3) & (self.arm_w(w) < .1))
        V, F = cut(V, F, [0, TOP, 0], [0, 1, 0])
        for s, x in (('.L', 1), ('.R', -1)): A, B, _ = self.limb('Thigh'+s, 'Shin'+s); V, F = cut(V, F, A+(B-A)*END, B-A, lambda c, x=x: c[0]*x > 0)
        V = relax(V, F, 14); N = normals(V, tris(F)); V = V + N*.012
        for s, x in (('.L', 1), ('.R', -1)):
            A, B, t = self.limb('Thigh'+s, 'Shin'+s); on = V[:, 0]*x > -1e-4; q = t(V); c = A+(B-A)*q[:, None]; o = V-c; r = np.maximum(np.linalg.norm(o, axis=1, keepdims=True), 1e-6); o /= r
            inner = np.clip(-o[:, 0]*x, 0, 1); a = np.arctan2(o[:, 2], o[:, 0]*x); f = smooth(.05, .75, q)
            grow = f*(.040 - .016*inner + .006*np.sin(a*4+1)*f); V = V + o*(grow*on)[:, None]
        V = relax(V, F, 3, .4); V2, F2 = decimate(V, F, 760); T = tris(F2); return V2, T, self.hinormals(V, F, V2), self.spread(self.weights(V2), T, 3)

    def skin_arms(self, start=.5, tri=760):
        V, F = self.select(lambda c, w: self.arm_w(w) > .4)
        for s, x in (('.L', 1), ('.R', -1)): A, B, _ = self.limb('UpperArm'+s, 'ForeArm'+s); V, F = cut(V, F, A+(B-A)*start, A-B, lambda c, x=x: c[0]*x > 0)
        V2, F2 = decimate(V, F, tri); return V2, tris(F2), self.hinormals(V, F, V2), self.weights(V2)
    def knees(self):
        V, F = self.select(lambda c, w: (c[:, 1] < .85) & (c[:, 1] > .1) & (np.abs(c[:, 0]) < .33) & (self.arm_w(w) < .1))
        for s, x in (('.L', 1), ('.R', -1)):
            A, B, _ = self.limb('Thigh'+s, 'Shin'+s); V, F = cut(V, F, A+(B-A)*.52, A-B, lambda c, x=x: c[0]*x > 0); A, B, _ = self.limb('Shin'+s, 'Foot'+s); V, F = cut(V, F, A+(B-A)*.24, B-A, lambda c, x=x: c[0]*x > 0)
        V2, F2 = decimate(V, F, 260); return V2, tris(F2), self.hinormals(V, F, V2), self.weights(V2)
    def socks(self):
        out = []
        for s, x in (('.L', 1), ('.R', -1)):
            A, B, _ = self.limb('Shin'+s, 'Foot'+s); n = 14; rows = []
            ts = [.19, .2, .245, .25, .33, .45, .6, .75, .88, 1.03]; pad = [.004, .013, .013, .006, .006, .006, .006, .006, .006, -.006]
            for t, p in zip(ts, pad):
                c = A+(B-A)*t; r, u, w = self.ring(c, B-A, [0, 0, 1], n, .15); r = np.where(np.isnan(r), np.nanmean(r), r); a = 2*np.pi*np.arange(n)/n; rows.append(c + (u*np.cos(a)[:, None] + w*np.sin(a)[:, None])*(r+p)[:, None])
            V = np.concatenate(rows); F = [[k*n+i, k*n+(i+1) % n, (k+1)*n+(i+1) % n, (k+1)*n+i] for k in range(len(ts)-1) for i in range(n)]; uv = np.stack([np.tile(np.arange(n)/n, len(ts)), np.repeat((np.array(ts)-.19)/.81, n)], 1); out.append((V, F, uv))
        V = np.concatenate([o[0] for o in out]); F = out[0][1] + [[i+len(out[0][0]) for i in f] for f in out[1][1]]; T = tris(F); c = V[T].mean(1); fn = np.cross(V[T[:, 1]]-V[T[:, 0]], V[T[:, 2]]-V[T[:, 0]]); ax = np.where(c[:, :1] > 0, self.sk.P[ID['Shin.L']][0], self.sk.P[ID['Shin.R']][0]); T = T[:, ::-1] if np.sum(fn[:, 0]*(c[:, 0]-ax[:, 0]*1.2)) < 0 else T; return V, T, normals(V, T), self.weights(V), np.concatenate([o[2] for o in out])
    def boots(self):
        """Lofted from heel to toe around the bare foot's outline, closed, with a flat sole."""
        n = 14; A = self.sk.P[ID['Foot.L']]; m = (self.W0[:, [ID['Foot.L'], ID['Toe.L'], ID['Shin.L']]].sum(1) > .5) & (self.V0[:, 1] < .16); P = self.V0[m]
        #        z      half width scale, top, bottom
        prof = [(-.066, .45, .086, .030), (-.061, .80, .104, .010), (-.045, 1.0, .118, 0), (-.015, 1.02, .124, 0), (.018, 1.02, .124, 0), (.045, 1.0, .118, 0), (.072, 1.0, .101, 0), (.105, 1.02, .087, 0), (.14, 1.03, .074, 0), (.175, 1.03, .063, 0), (.205, .93, .054, .002), (.226, .72, .045, .008), (.238, .40, .034, .016)]
        rows = []
        for z, k, h, yb in prof:
            q = P[abs(P[:, 2]-np.clip(z, -.028, .19)) < .013]; lo, hi = q[:, 0].min(), q[:, 0].max(); hw = ((hi-lo)/2+.005)*k; a = 2*np.pi*(np.arange(n)+.5)/n; c, si = np.cos(a), np.sin(a); up = np.clip(si, 0, 1); y = yb+(h-yb)*np.where(si > 0, .24+.76*up**.8, .24*(1-np.minimum(1, -si*2.2)))
            rows.append(np.stack([(lo+hi)/2 + hw*np.sign(c)*np.abs(c)**.75*(1-(.30 if z < .08 else .12)*up), y, np.full(n, z)], 1))
        K = len(rows); V = np.concatenate(rows + [rows[0].mean(0, keepdims=True), rows[-1].mean(0, keepdims=True)]); F = [[k*n+i, k*n+(i+1) % n, (k+1)*n+(i+1) % n, (k+1)*n+i] for k in range(K-1) for i in range(n)] + [[(i+1) % n, i, K*n] for i in range(n)] + [[(K-1)*n+i, (K-1)*n+(i+1) % n, K*n+1] for i in range(n)]
        T = tris(F); c = V.mean(0); vol = np.sum(np.cross(V[T[:, 0]]-c, V[T[:, 1]]-c)*(V[T[:, 2]]-c)); T = T[:, ::-1] if vol < 0 else T
        uv = np.stack([np.clip((V[:, 2]+.066)/.304, 0, 1), np.clip(1-V[:, 1]/.13, 0, 1)], 1); W = np.zeros((len(V), NJ)); zf = smooth(.115, .18, V[:, 2]); W[:, ID['Toe.L']] = zf; ank = smooth(.095, .125, V[:, 1])*.45*(1-zf); W[:, ID['Shin.L']] = ank; W[:, ID['Foot.L']] = 1-zf-ank
        k = len(V); V2 = np.concatenate([V, V*[-1, 1, 1]]); T2 = np.concatenate([T, T[:, ::-1]+k]); return V2, T2, normals(V2, T2), np.concatenate([W, W[:, MIRROR]]), np.concatenate([uv, uv])

    def head(self, tri=1250):
        V, F = self.select(lambda c, w: w[:, [ID['Head'], ID['Neck']]].sum(1) + (c[:, 1] > 1.47) * (np.abs(c[:, 0]) < .13) > .5); V, F = cut(V, F, [0, 1.508, 0], [0, -1, -.42])
        # the base mesh keeps the inside of the mouth and open eye sockets: close them by dropping inner faces, then add the eyeballs
        cen = np.array([V[f].mean(0) for f in F]); N = normals(V, tris(F)); ok = []
        for f, c in zip(F, cen):
            n = np.cross(V[f[1]]-V[f[0]], V[f[2]]-V[f[0]]); n = n/max(np.linalg.norm(n), 1e-9); h = self.tree.ray_cast(Vector(c+n*.0015), Vector(n), .05); ok.append(h[0] is None or c[1] < 1.6 or abs(c[0]) > .06 or c[2] < .05)
        V, F = compact(V, [f for f, k in zip(F, ok) if k]); bm = to_bm(V, F); bmesh.ops.holes_fill(bm, edges=[e for e in bm.edges if e.is_boundary and min(v.co.y for v in e.verts) > 1.6], sides=0); bmesh.ops.recalc_face_normals(bm, faces=bm.faces); V, F = from_bm(bm); bm.free(); V2, F2 = decimate(V, F, tri); N2 = self.hinormals(V, F, V2); return V2, tris(F2), N2, self.weights(V2)
    def eyes(self, G):
        E = [f for s in 'lr' for f in G['helper-%s-eye' % s]]; V, F = compact(self.b.V, E); c = V[:, 2]; V, F = compact(V, [f for f in F if V[f][:, 2].mean() > c.max()-.016]); V2, F2 = decimate(V, F, 60); W = np.zeros((len(V2), NJ)); W[:, ID['Head']] = 1; T = tris(F2); return V2, T, normals(V2, T), W

    def scalp(self, line, thick, tri, relaxn=6, noise=0):
        """Hair: the part of the head behind the hairline, pushed out by thick(p)."""
        H = self.sk.P[ID['Head']]; V, F = self.select(lambda c, w: w[:, ID['Head']] > .6); C = np.array([0, 1.735, .045]); q = lambda P: (P-C)/[.078, .115, .1]
        n = normals(V, tris(F)); c = np.array([V[f].mean(0) for f in F]); cn = np.array([n[f].mean(0) for f in F]); keep = line(q(c)) & (np.sum(cn*(c-C), 1) > 0) & (np.abs(c[:, 0]) < .0815)
        V, F = compact(V, [f for f, k in zip(F, keep) if k]); V = relax(V, F, relaxn); n = normals(V, tris(F)); d = V-C; d /= np.linalg.norm(d, axis=1, keepdims=True); b, _ = boundary(F, len(V)); t = thick(q(V)); g = np.where(b, -.003, 1.0)
        rng = np.random.default_rng(3); V = V + (n*.6+d*.4)*np.where(b, -.003, t + noise*rng.standard_normal(len(V)))[:, None]; V = relax(V, F, 1 if noise else 2, .4)
        V2, F2 = decimate(V, F, tri); b2, _ = boundary(F2, len(V2)); t2 = thick(q(V2))
        for i, p in enumerate(V2):  # never sink below the low-poly skull
            loc, nr, _, dist = self.skull.find_nearest(Vector(p)); side = (Vector(p)-loc).dot(nr); need = -.004 if b2[i] else max(.006, t2[i]*.7)
            if side < need or b2[i]: V2[i] = np.array(loc) + np.array(nr)*need
        W = np.zeros((len(V2), NJ)); W[:, ID['Head']] = 1; return V2, tris(F2), normals(V2, tris(F2)), W

# ---------- hair styles: (hairline test, thickness) on head coordinates scaled so the skull is about a unit sphere ----------
def line(front, side, back):
    """front: hairline height on the forehead, side: how far the sideburn comes down, back: height at the nape."""
    def f(q):
        a = np.arctan2(np.abs(q[:, 0]), q[:, 2]); h = np.interp(a, [0, .6, .85, 1.05, 1.5, 1.62, 2.05, 2.25, 2.6, np.pi], [front, front-.03, front-.10, side, side, side+.30, side+.24, back+.2, back, back]); return q[:, 1] > h
    return f
def lumps(q): return np.sin(q[:, 0]*8+1)*np.sin(q[:, 1]*9)*np.sin(q[:, 2]*8+2)*1.6
HAIR = {
    'Buzz': (line(.52, -.12, -.5), lambda q: .0035 + 0*q[:, 0], 300, 6, 0),
    'Crop': (line(.46, -.15, -.55), lambda q: .010 + .012*smooth(.2, .9, q[:, 1]) + .006*smooth(0, .8, q[:, 2]), 340, 6, 0),
    'Quiff': (line(.52, -.08, -.42), lambda q: .006 + .030*smooth(.45, 1.0, q[:, 1]) + .022*smooth(.2, .8, q[:, 2])*smooth(.4, .8, q[:, 1]), 380, 6, 0),
    'Afro': (line(.44, -.14, -.6), lambda q: .036 + .020*smooth(.2, 1, q[:, 1]) + .005*lumps(q), 420, 8, .004),
    'Curls': (line(.44, -.14, -.55), lambda q: .012 + .024*smooth(.35, .9, q[:, 1]) + .008*smooth(.2, .9, q[:, 2]) + .009*lumps(q), 520, 6, .004),
    'Swept': (line(.50, -.2, -1.0), lambda q: .013 + .016*smooth(.4, 1, q[:, 1]) + .020*smooth(.2, -.8, q[:, 2])*smooth(.5, -.8, q[:, 1]), 440, 6, 0),
}

def uv_wrap(V, T, u, v, rect):
    """Per-corner uv for an angle-like u that wraps: unshare vertices so no triangle spans the seam. Returns vertex map, uv, triangles."""
    U = u[T]; U = np.where(U.max(1, keepdims=True)-U > .5, U+1, U); keys = {}; vm = []; out = []; t2 = np.empty_like(T)
    for a in range(len(T)):
        for c in range(3):
            k = (int(T[a, c]), round(float(U[a, c]), 5))
            if k not in keys: keys[k] = len(vm); vm.append(k[0]); out.append((k[1], v[T[a, c]]))
            t2[a, c] = keys[k]
    return np.array(vm), np.array(out), t2
def uv_split(T, label, uvs):
    """Faces carry a label; uvs[label] is a full per-vertex uv array. Vertices are duplicated where labels meet."""
    keys = {}; vm = []; out = []; t2 = np.empty_like(T)
    for a in range(len(T)):
        for c in range(3):
            k = (int(T[a, c]), int(label[a]))
            if k not in keys: keys[k] = len(vm); vm.append(k[0]); out.append(uvs[k[1]][k[0]])
            t2[a, c] = keys[k]
    return np.array(vm), np.array(out), t2

def occlusion(parts, rays=48, far=.35):
    """Ambient occlusion baked to vertex colours, cast against everything that is worn together."""
    V = np.concatenate([p['p'] for p in parts]); o = np.cumsum([0]+[len(p['p']) for p in parts]); T = np.concatenate([p['i']+k for p, k in zip(parts, o)]); tree = BVHTree.FromPolygons(V.tolist(), T.tolist())
    g = np.arange(rays)+.5; ph = np.arccos(1-g/rays); th = np.pi*(1+5**.5)*g; D = np.stack([np.cos(th)*np.sin(ph), np.sin(th)*np.sin(ph), np.cos(ph)], 1)
    for p in parts:
        ao = np.ones(len(p['p']))
        for i, (v, n) in enumerate(zip(p['p'], p['n'])):
            t = np.cross(n, [0, 1, 0] if abs(n[1]) < .9 else [1, 0, 0]); t /= np.linalg.norm(t); b = np.cross(n, t); o0 = Vector(v + n*.006); hit = 0
            for d in D:
                h = tree.ray_cast(o0, Vector(t*d[0]+b*d[1]+n*d[2]), far)
                if h[3] is not None: hit += (1-h[3]/far)*d[2]*2
            ao[i] = 1-hit/rays
        p['ao'] = np.clip(ao, 0, 1)

def build_parts(body, sk):
    B = Builder(body, sk); P = {}
    def add(name, V, T, N, W, uv): P[name] = dict(p=V, i=T, n=N, w=W, uv=uv)
    # shirt: torso wraps the full sheet with the middle of the back at u = .5, sleeves unroll along the arm
    V, T, N, W = B.shirt(); c = V[T].mean(1); arm = {}
    lab = np.zeros(len(T), int); uvs = [None]*3
    ang = np.arctan2(V[:, 0], V[:, 2]+.01); g = np.linspace(-np.pi, np.pi, 181); rx, rz = .175, .115; L = np.concatenate([[0], np.cumsum(np.hypot(np.diff(rx*np.sin(np.arctan2(np.sin(g)*rz, np.cos(g)*rx)*0+g)), np.diff(rz*np.cos(g))))]); L /= L[-1]
    ell = np.arctan2(V[:, 0]/rx, (V[:, 2]+.01)/rz); u = np.interp(ell, g, L); u = (u + .5) % 1  # seen from outside, text painted on the sheet reads left to right
    v = 1-np.clip((V[:, 1]-.86)/(1.555-.86), 0, 1)
    for s, x, k in (('.L', 1, 1), ('.R', -1, 2)):
        A, Bq, t = B.limb('UpperArm'+s, 'ForeArm'+s); a = (Bq-A)/np.linalg.norm(Bq-A); q = t(V); e1 = np.cross(a, [0, 0, 1]); e1 /= np.linalg.norm(e1); e2 = np.cross(a, e1); o = V-A; w = (np.arctan2(o @ e2, o @ e1*x)/(2*np.pi)) % 1; w = 1-np.abs(2*w-1)
        p, n = B.armhole(s); lab[((c-p) @ n > 0) & B.near_arm(c, s)] = k; uvs[k] = uvrect('sleeve'+s[1], w, np.clip((q-.05)/.68, 0, 1))
    body_f = lab == 0; vm, uv, t0 = uv_wrap(V, T[body_f], u, v, 'torso'); uv = uvrect('torso', uv[:, 0], uv[:, 1])
    vm2, uv2, t2 = uv_split(T[~body_f], lab[~body_f], uvs); vm = np.concatenate([vm, vm2]); add('Shirt', V[vm], np.concatenate([t0, t2+len(uv)]), N[vm], W[vm], np.concatenate([uv, uv2]))
    # shorts: one rectangle a leg, front half on the left and back half on the right, both as seen from outside
    V, T, N, W = B.shorts(); c = V[T].mean(1); lab = (c[:, 0] < 0)*2 + (c[:, 2] < .01); uvs = []
    for s, x in (('.L', 1), ('.R', -1)):
        A, Bq, t = B.limb('Thigh'+s, 'Shin'+s); a = np.arctan2(V[:, 2]-.01, (V[:, 0]-A[0]*np.clip((1.0-V[:, 1])/.08, 0, 1))*x)/np.pi; vv = 1-np.clip((V[:, 1]-.62)/.42, 0, 1)
        for side in (1, -1): f = np.where(a*side >= 0, np.abs(a), np.where(np.abs(a) > .5, 1, 0)); uvs.append(uvrect('shorts'+s[1], (0 if side > 0 else .5)+.5*(1-f if side*x > 0 else f), vv))
    vm, uv, t0 = uv_split(T, lab, uvs); add('Shorts', V[vm], t0, N[vm], W[vm], uv)
    swatch = lambda n, V: uvrect(n, np.full(len(V), .5), np.full(len(V), .5))
    def merge(name, *q): o = np.cumsum([0]+[len(x[0]) for x in q]); P[name] = dict(p=np.concatenate([x[0] for x in q]), i=np.concatenate([x[1]+k for x, k in zip(q, o)]), n=np.concatenate([x[2] for x in q]), w=np.concatenate([x[3] for x in q]), uv=np.concatenate([x[4] for x in q]))
    V, T, N, W, uv = B.socks(); add('Socks', V, T, N, W, uvrect('sock', 1-np.abs(2*uv[:, 0]-1), uv[:, 1]))
    V, T, N, W, uv = B.boots(); add('Boots', V, T, N, W, uvrect('boot', uv[:, 0], uv[:, 1]))
    # head: the face is a front projection, everything facing away uses the plain skin swatch
    V, T, N, W = B.head(); B.skull = BVHTree.FromPolygons(V.tolist(), T.tolist()); c = V[T].mean(1); fn = np.cross(V[T[:, 1]]-V[T[:, 0]], V[T[:, 2]]-V[T[:, 0]]); fn /= np.linalg.norm(fn, axis=1, keepdims=True); face = (c[:, 2] > .055) & (fn[:, 2] > -.15) & (np.abs(c[:, 0]) < .076) & (c[:, 1] > 1.585)
    vm, uv, t0 = uv_split(T, face.astype(int), [swatch('skin', V), uvrect('face', np.clip(.5+V[:, 0]/.18, 0, 1), np.clip((1.825-V[:, 1])/.225, 0, 1))]); head = (V[vm], t0, N[vm], W[vm], uv)
    arms = B.skin_arms(); kn = B.knees(); ep, et = [], []
    for x in (1, -1):  # a strip behind each eyelid so the sockets are never open
        k = len(ep); ex = np.array([.012, .024, .036, .048])*x; ep += [[u, y, .1445-(abs(u)-.012)*.4] for y in (1.725, 1.709, 1.693) for u in ex]; q = [[k+r*4+c, k+(r+1)*4+c, k+(r+1)*4+c+1, k+r*4+c+1] for r in range(2) for c in range(3)]; et += [t[::x] for t in tris(q).tolist()]
    ep = np.array(ep); W = np.zeros((len(ep), NJ)); W[:, ID['Head']] = 1; eyes = (ep, np.array(et), np.tile([0, 0, 1.], (len(ep), 1)), W, uvrect('face', .5+ep[:, 0]/.18, (1.825-ep[:, 1])/.225))
    merge('Skin', head, eyes, (*arms, swatch('skin', arms[0])), (*kn, swatch('skin', kn[0])))
    for n, (l, t, k, r, z) in HAIR.items(): V, T, N, W = B.scalp(l, t, k, r, z); add('Hair_'+n, V, T, N, W, swatch('hair', V))
    # goalkeeper extras, grown from the arm skin
    A = B.skin_arms(.42, 700); wr = sk.P[ID['Hand.L']]; f0 = sk.P[ID['ForeArm.L']]
    def upto(a, b):  # arm skin between two points along the forearm, with clean edges
        V, F = A[0], A[1].tolist()
        for x in (1, -1):
            for q, n in ((b, 1), (a, -1)):
                if q is not None: V, F = cut(V, F, (f0+(wr-f0)*q)*[x, 1, 1], (wr-f0)*[x, 1, 1]*np.array(n), lambda c, x=x: c[0]*x > 0)
        T = tris(F); return V, T, B.hinormals(A[0], A[1].tolist(), V), B.weights(V)
    V, T, N, W = upto(None, .95); add('LongSleeves', V+N*.010, T, N, W, swatch('long', V)); V, T, N, W = upto(.86, None); add('Gloves', V+N*.013, T, N, W, swatch('glove', V))
    worn = ['Shirt', 'Shorts', 'Socks', 'Boots', 'Skin']; occlusion([P[n] for n in worn])
    for n in P:
        if n not in worn: P[n].update(ao=np.ones(len(P[n]['p'])))
    return P
