"""Every animation clip: motion capture and library clips cleaned up, plus poses keyed by hand where no free source exists.
All clips are right-footed / right-sided; the game mirrors them for the left. Returns {name: (seconds, hips, W, loop)}."""
import glob, os
import numpy as np
from skeleton import *
from motion import *

def stride_length(v): v = min(v, 11); return .41 + .7326*v - .03214*v*v   # keep in step with src/sim/gait.js
FPS = 60

# ---------- hand posing ----------
class Poser:
    """Poses in anatomical terms, in degrees. arm = (elevation from hanging, plane 0 forward / 90 sideways / 180 back, twist)."""
    def __init__(self, sk):
        self.sk = sk; self.N = np.tile(I4, (NJ, 1)); D = np.array([0, -1., 0])
        for s in 'LR':
            for a, b in (('UpperArm', 'ForeArm'), ('ForeArm', 'Hand'), ('Thigh', 'Shin'), ('Shin', 'Foot')): self.N[ID[a+'.'+s]] = qarc(sk.P[ID[b+'.'+s]]-sk.P[ID[a+'.'+s]], D)
            self.N[ID['Hand.'+s]] = self.N[ID['ForeArm.'+s]]
    BASE = dict(hip=(0, 0, 0), at=(0, 0), h=.985, spine=(0, 0, 0), chest=(0, 0, 0), neck=(0, 0, 0), head=(0, 0, 0), armL=(12, 70, 0), armR=(12, 70, 0), elbowL=15, elbowR=15, handL=0, handR=0, kneeL=0, kneeR=0, legL=(0, 5, 0), legR=(0, 5, 0), footL=None, footR=None, ankleL=None, ankleR=None)
    def __call__(self, base=None, **k):
        p = dict(base or self.BASE); p.update(k); return p
    def solve(self, p):
        W = np.tile(I4, (NJ, 1)); R = {}; e = lambda v: qm(qm(deg(Y, v[1]), deg(X, v[0])), deg(Z, v[2]))  # (forward, turn left, lean right)
        R['Hips'] = e(p['hip']); W[0] = R['Hips']; prev = 'Hips'
        for n in ('Spine', 'Chest', 'Neck', 'Head'): R[n] = qm(R[prev], e(p[n.lower()])); W[ID[n]] = R[n]; prev = n
        hips = np.array([p['at'][0], p['h'], p['at'][1]], float)
        for s, x in (('L', 1), ('R', -1)):
            el, az, tw = p['arm'+s]; a = np.radians(az); d = np.array([np.sin(a)*x, 0, np.cos(a)]); ax = np.cross([0, -1., 0], d); up = max(0, el-50)/130
            C = qm(R['Chest'], qm(deg(Z, 24*up*x*np.sin(a)**2+10*up*x), deg(Y, -10*x*min(1, el/90)*np.cos(a)))); W[ID['Shoulder.'+s]] = C
            U = qm(R['Chest'], qm(qaxis(ax, np.radians(el)), deg(Y, tw*x))); F = qm(U, deg(X, -p['elbow'+s])); H = qm(F, deg(X, -p['hand'+s])); W[ID['UpperArm.'+s]] = qm(U, self.N[ID['UpperArm.'+s]]); W[ID['ForeArm.'+s]] = qm(F, self.N[ID['ForeArm.'+s]]); W[ID['Hand.'+s]] = qm(H, self.N[ID['Hand.'+s]])
            fl, ab, ro = p['leg'+s]; T = qm(R['Hips'], qm(qm(deg(Z, ab*x), deg(X, -fl)), deg(Y, ro*x))); S = qm(T, deg(X, p['knee'+s])); W[ID['Thigh.'+s]] = qm(T, self.N[ID['Thigh.'+s]]); W[ID['Shin.'+s]] = qm(S, self.N[ID['Shin.'+s]])
            an = p['ankle'+s]; W[ID['Foot.'+s]] = W[ID['Toe.'+s]] = qm(S, deg(X, an or 0))
            f = p['foot'+s]
            if f is not None:  # (x, height, z, toes out, toes down): solve the leg to put the boot there
                q = qm(deg(Y, f[3]*x), deg(X, f[4])); g = np.array([f[0], f[1], f[2]], float); b = BALL[s]; h0 = HEEL[s]
                A = g + qr(deg(Y, f[3]*x), b*[1, 0, 1]) - qr(q, b) if f[4] >= 0 else g + qr(deg(Y, f[3]*x), h0*[1, 0, 1]) - qr(q, h0); a0 = ID['Thigh.'+s]
                H0 = hips+qr(W[0], self.sk.off[a0]); dirn = qn3(A-H0); fwd = qr(q, qn3(np.array([.10*x, 0, 1.]))); W[a0] = self.leg_frame(dirn, fwd, s)
                W[ID['Shin.'+s]] = W[a0]; W[ID['Foot.'+s]] = q; W[ID['Toe.'+s]] = q if f[4] < 8 else deg(Y, f[3]*x)
                if f[4] >= 8 and f[1] > .02: W[ID['Toe.'+s]] = q
                w = ik(self.sk, hips[None], W[None], s, A[None], q[None])[0]; t = W[ID['Toe.'+s]]; W = w; W[ID['Toe.'+s]] = t
        return hips, W
    def leg_frame(self, d, fwd, s):
        """Orientation for a straight leg along d whose knee will bend towards fwd."""
        y = -d; z = fwd-y*(fwd @ y); z = qn3(z); x = np.cross(y, z); return qm(qmat(np.stack([x, y, z], 1)), self.N[ID['Thigh.'+s]])
    def clip(self, keys, loop=False, fps=FPS):
        """keys: [(seconds, pose)]. Cubic through the keys."""
        t = np.array([k[0] for k in keys], float); s = [self.solve(k[1]) for k in keys]; H = np.array([a[0] for a in s]); L = unflip(local(np.array([a[1] for a in s]))); n = int(round((t[-1]-t[0])*fps))+1; T = t[0]+np.arange(n)/fps
        h = hermite(t, H, T, loop); l = hermite(t, L.reshape(len(t), -1), T, loop).reshape(n, NJ, 4); W = world(qn(l)); return (h[:-1], W[:-1]) if loop else (h, W)

def hermite(t, V, T, loop=False):
    n = len(t); m = np.zeros_like(V)
    for i in range(n):
        if 0 < i < n-1: a, b = (V[i]-V[i-1])/(t[i]-t[i-1]), (V[i+1]-V[i])/(t[i+1]-t[i]); m[i] = np.where(a*b > 0, 2*a*b/(a+b+1e-12*np.sign(a+b)), 0)*1.0  # monotone: no overshoot
        elif loop: a, b = (V[-1]-V[-2])/(t[-1]-t[-2]), (V[1]-V[0])/(t[1]-t[0]); m[i] = np.where(a*b > 0, 2*a*b/(a+b+1e-12), 0)
    i = np.clip(np.searchsorted(t, T, 'right')-1, 0, n-2); d = (t[i+1]-t[i])[:, None]; u = ((T-t[i])[:, None]/d); a, b = V[i], V[i+1]
    return (2*u**3-3*u**2+1)*a + (u**3-2*u**2+u)*d*m[i] + (-2*u**3+3*u**2)*b + (u**3-u**2)*d*m[i+1]

RADII = {'Hips': .105, 'Spine': .10, 'Chest': .115, 'Neck': .05, 'Shin.L': .055, 'Shin.R': .055, 'ForeArm.L': .045, 'ForeArm.R': .045, 'Hand.L': .035, 'Hand.R': .035, 'UpperArm.L': .06, 'UpperArm.R': .06}
def underside(sk, h, W):
    """Height of the lowest point of the body in each frame."""
    P = sk.fk(h, W); lo = np.min([P[:, ID[n], 1]-r for n, r in RADII.items()], 0); hd = P[:, 4]+qr(W[:, 4], [0, .09, .02]); lo = np.minimum(lo, hd[:, 1]-.10)
    for s in 'LR': lo = np.minimum(lo, np.stack(lowest(sk, P, W, s), 1)[..., 1].min(1))
    return lo
def settle(sk, h, W, mode='floor', k=2):
    """floor: only push up out of the ground. touch: always rest on it. A number: rest on it up to that time in seconds, then push up only."""
    lo = underside(sk, h, W); d = np.where(lo < 0, -lo, 0) if mode == 'floor' else -lo
    if not isinstance(mode, str): t = np.arange(len(h))/FPS; d = np.where((t <= mode) | (lo < 0), -lo, 0)
    for _ in range(k): d = np.maximum(d*(1 if mode == 'floor' else 0), np.convolve(np.pad(d, 2, mode='edge'), [.1, .2, .4, .2, .1], 'valid'))
    h = h.copy(); h[:, 1] += d; return h, W
def pin(sk, h, W, s, a, b, fade=.08, y=True):
    """Hold a foot where it is at time a until time b."""
    P = sk.fk(h, W); n = len(h); t = np.arange(n)/FPS; f = ID['Foot.'+s]; i = int(round(a*FPS)); q0 = W[i, f]; A = P[:, f].copy(); q = W[:, f].copy(); w = np.clip(np.minimum((t-a)/fade+1, (b-t)/fade+1), 0, 1); w = w*w*(3-2*w)
    tq = np.tile(q0, (n, 1)); W2 = ik(sk, h, W, s, A*(1-w[:, None])+P[i, f]*w[:, None], qlerp(q, tq, w)); W2[:, ID['Toe.'+s]] = qlerp(W[:, ID['Toe.'+s]], np.tile(W[i, ID['Toe.'+s]], (n, 1)), w); return h, W2
def cut(c, a, b): return c[0][a:b], c[1][a:b]
def warp(c, t_out, t_in, dur):
    """Retime: output times t_out come from source times t_in (seconds)."""
    T = np.arange(int(round(dur*FPS))+1)/FPS; return resample(*c, np.interp(T, t_out, t_in)*FPS)
def stay(h): h = h.copy(); h[:, [0, 2]] -= h[:1, [0, 2]]; return h
def level(h, k=1.0):
    """Take steady travel out of a take, keep the sway."""
    f = np.linspace(0, 1, len(h))[:, None]; h = h.copy(); t = h[:1]+f*(h[-1:]-h[:1]); h[:, [0, 2]] -= (t*k)[:, [0, 2]]; return h
def lean(W, d, parts=(('Spine', .4), ('Chest', .6)), head=.75):
    for n, k in parts: W = bend(W, n, deg(X, d*k))
    return bend(W, 'Head', deg(X, -d*head))

def elbows(sk, h, W, least, k=.85):
    """Bend the elbows to at least this many degrees where the source left them straighter."""
    for s in 'LR':
        P = sk.fk(h, W); a = qn3(P[:, ID['ForeArm.'+s]]-P[:, ID['UpperArm.'+s]]); b = qn3(P[:, ID['Hand.'+s]]-P[:, ID['ForeArm.'+s]]); f = np.degrees(np.arccos(np.clip((a*b).sum(1), -1, 1))); W = bend(W, 'ForeArm.'+s, qaxis(qn3(np.cross(a, b)), np.radians(np.maximum(least-f, 0)*k)))
    return W
def raise_hips(sk, h, W, d):
    """Lift the hips by d (per frame) with both feet left where they are."""
    P = sk.fk(h, W); h = h.copy(); h[:, 1] += d
    for s in 'LR': W = ik(sk, h, W, s, P[:, ID['Foot.'+s]])
    return h, W

def build_clips(sk, src):
    sole(sk); g1 = GLB(glob.glob(src+'/ual1/**/AnimationLibrary_Godot_Standard.glb', recursive=True)[0]); g2 = GLB(glob.glob(src+'/ual2/**/UAL2_Standard.glb', recursive=True)[0])
    bvh = lambda n: from_bvh(sk, os.path.join(src, 'cmu', n+'.bvh')); u1 = lambda n: from_glb(sk, g1, 'ual1', n); u2 = lambda n: from_glb(sk, g2, 'ual2', n); C = {}; pz = Poser(sk)
    def add(name, c, loop=False, dur=None): C[name] = (dur or (len(c[0])-(0 if loop else 1))/FPS, c[0], c[1], loop)

    # ---------- locomotion loops: 48 frames a cycle, right foot furthest forward at 0 ----------
    N = 48; loop = lambda n, a=0: to_loop(sk, *cut(bvh(n), a, None), N)[:2]; walk, jog, run = loop('16_16', 60), loop('16_45'), loop('127_08', 14)
    h, W = cut(u1('Sprint_Loop'), 0, -1); P = sk.fk(h, W); k = int((P[:, ID['Foot.R'], 2]-P[:, ID['Foot.L'], 2]).argmax()); s = symmetric(np.roll(h, -k, 0), np.roll(W, -k, 0)); t = np.arange(N)/N; spr = (cyc(s[0], t), cyc(s[1], t))
    swing = ['Thigh.L', 'Thigh.R', 'UpperArm.L', 'UpperArm.R']
    walk = (walk[0], gain(walk[1], swing, 1.12)); jog = (jog[0], gain(jog[1], ['UpperArm.L', 'UpperArm.R', 'Spine', 'Chest'], 1.25)); run = (run[0], gain(lean(run[1], -14), ['UpperArm.L', 'UpperArm.R'], 1.2)); spr = (spr[0], elbows(sk, spr[0], lean(spr[1], -26), 92))
    for n, c, v, td, to, up, fw in (('walk', walk, 1.6, .0, .60, 0, 0), ('jog', jog, 4.6, .055, .34, -.01, .02), ('run', run, 6.5, .085, .335, .06, .03), ('sprint', spr, 9., .13, .355, 0, .03)):
        S = stride_length(v); add(n, stride(sk, *c, S, td, to, up=up, fwd=fw), True, S/v)
    # back-pedal: a short upright jog, played backwards. Reversed, the right foot is still furthest forward at 0.
    b = mix(jog, walk, .35); b = (b[0]*[.6, 1, 1]-[0, .035, 0], gain(lean(b[1], -4), swing, .8)); S = stride_length(2.6); h, W = stride(sk, *b, S, .02, .40, fwd=.02); r = lambda a: np.roll(a[::-1], 1, 0); h, W = r(h), r(W); W = qlerp(W, world(np.tile(local(W).mean(0)/np.linalg.norm(local(W).mean(0), axis=-1, keepdims=True), (N, 1, 1))), np.where(np.isin(np.arange(NJ), [ID[x+q] for x in ('UpperArm', 'ForeArm') for q in ('.L', '.R')]), .4, 0)[None].repeat(N, 0)); add('backpedal', (h, W), True, S/2.6)

    # ---------- standing ----------
    h, W = cut(u1('Idle_Loop'), 0, -1); h = stay(h); W = lean(W, -6); P = sk.fk(h, W)
    for s in 'LR': W = ik(sk, h, W, s, P[:, ID['Foot.'+s]]*[.6, 1, .8])  # a relaxed stance, not a wide one
    add('idle', settle(sk, h, W, 'touch'), True)
    crouch = dict(h=.86, hip=(14, 0, 0), spine=(8, 0, 0), chest=(6, 0, 0), neck=(-8, 0, 0), head=(-14, 0, 0), armL=(34, 55, 10), armR=(34, 55, 10), elbowL=62, elbowR=62, footL=(.235, 0, .07, 10, 0), footR=(-.235, 0, -.05, 12, 0))
    q = pz(**crouch); add('ready', pz.clip([(0, q), (.28, pz(q, h=.838, hip=(17, 0, 1), armL=(38, 55, 10), armR=(30, 55, 10))), (.56, q), (.84, pz(q, h=.838, hip=(17, 0, -1), armL=(30, 55, 10), armR=(38, 55, 10))), (1.12, q)], True), True)
    q = pz(**{**crouch, 'h': .80, 'hip': (22, 0, 0), 'armL': (46, 42, 25), 'armR': (46, 42, 25), 'elbowL': 68, 'elbowR': 68, 'handL': -12, 'handR': -12, 'footL': (.30, 0, .02, 14, 0), 'footR': (-.30, 0, .02, 14, 0)}); GKR = q
    add('gk_ready', pz.clip([(0, q), (.3, pz(q, h=.775, hip=(25, 0, 1.5), armL=(50, 42, 25))), (.6, q), (.9, pz(q, h=.775, hip=(25, 0, -1.5), armR=(50, 42, 25))), (1.2, q)], True), True)
    # side shuffle to the player's left, two pushes a cycle; both feet track the ground at the speed of the slide
    S = stride_length(2.6); keys = []; T = 1.0
    hh = []; ww = []; d2 = .30; half = S/2*d2
    for i in range(N):
        a = (i/N*2) % 1; f = []
        for off, x0, out in ((0.0, .30, 12), (.42, -.24, 12)):  # lead (left) foot lands first, trail foot closes up
            u = (a-off) % 1
            if u < 2*d2: x = x0+S/2*d2-S/2*u; y = 0
            else: v = (u-2*d2)/(1-2*d2); e = v*v*(3-2*v); x = x0-S/2*d2+e*S*d2; y = .075*np.sin(np.pi*v)
            f.append((x, y, .02 if x0 > 0 else -.03, out, 14*np.sin(np.pi*max(0, (u-2*d2)/(1-2*d2)))))
        bob = np.cos(2*np.pi*(a-.30)); pp = pz(**{**crouch, 'h': .865+.022*-bob, 'hip': (13, 0, -4), 'spine': (7, 0, 2), 'armL': (40+6*bob, 62, 10), 'armR': (40-6*bob, 62, 10), 'footL': f[0], 'footR': f[1]}); hp, wp = pz.solve(pp); hh.append(hp); ww.append(wp)
    add('shuffle', (np.array(hh), np.array(ww)), True, S/2.6)

    # ---------- kicking: subject 11 for the full swing, subject 10 for the shorter one. The ball is struck at .40 s in every kick clip ----------
    def kick(n, f0, pre, post, yaw=0):
        c = bvh(n); a = f0-int(pre*FPS); h, W = cut(c, a, f0+int(post*FPS)+1); i = f0-a; f = qr(W[i, ID['Foot.L']], Z); h, W = turn(h, W, -np.arctan2(f[0], f[2])+np.radians(yaw)); return h, W
    h, W = kick('11_01', 203, .40, .62, 6); fz = sk.fk(h, W)[:, ID['Foot.L']]; i = 24; h = h-[fz[i, 0]-.10, 0, fz[i, 2]-.02]; h, W = settle(sk, h, W, 'touch'); h, W = pin(sk, h, W, 'L', .33, .80); W = gain_about(W, 24, ['Thigh.R', 'Shin.R'], 1.08); add('kick_shot', settle(sk, h, W))
    h, W = kick('10_05', 150, .40, .55, 2); fz = sk.fk(h, W)[:, ID['Foot.L']]; h = h-[fz[i, 0]-.10, 0, fz[i, 2]-.02]; h, W = settle(sk, h, W, 'touch'); h, W = pin(sk, h, W, 'L', .33, .75)
    t = np.arange(len(h))/FPS; env = np.exp(-((t-.42)/.12)**2); th = ID['Thigh.R']; P = sk.fk(h, W); ax = qn3(P[:, ID['Foot.R']]-P[:, th]); W = bend(W, 'Thigh.R', qaxis(ax, np.radians(48)*env)); W[:, ID['Toe.R']] = W[:, ID['Foot.R']]; h, W = raise_hips(sk, h, W, .075*np.exp(-((t-.44)/.17)**2)); add('kick_pass', settle(sk, h, W))
    keyed(add, pz, sk, GKR)

    # ---------- the ground ----------
    c = u2('Slide_Start'); h, W = c; k = 34; h, W = h[8:k], W[8:k]; add('slide', settle(sk, stay(h)*[1, 1, .25], W))
    h, W = u2('Slide_Exit'); add('slide_up', settle(sk, stay(h)*[1, 1, .25], W))
    c = bvh('90_16'); h, W = cut(c, 212, 250); h, W = turn(h, W, -np.arctan2(*sk_dir(sk, h, W))); lo = underside(sk, h, W); lo0 = lo[-6:].min(); h = level(h); h[:, 0] = 0; h[:, 2] = 0; h[:, 1] = (h[:, 1]-lo0)*np.linspace(.78, 1, len(h)); h, W = settle(sk, h, W); add('fall', warp((h, W), [0, .46], [0, (len(h)-1)/FPS], .46))
    c = bvh('77_16'); h, W = cut(c, 100, 222); h, W = turn(h, W, -np.arctan2(*sk_dir(sk, h, W))); h, W = settle(sk, stay(h), W, 'touch', 4); h, W = warp((h, W), [0, .25, 1.0], [0, .45, 2.0], 1.0); add('get_up', (h, W))
    return C

def sk_dir(sk, h, W):
    """Horizontal direction a lying body points (pelvis to head) or a standing one faces, at the first frame."""
    P = sk.fk(h[:1], W[:1])[0]; v = P[4]-P[0]; return (v[0], v[2]) if np.hypot(v[0], v[2]) > .35 else tuple(qr(W[0, 0], Z)[[0, 2]])
def gain_about(W, i, joints, g):
    L = local(W)
    for n in joints: j = ID[n]; L[:, j] = qm(L[i, j], qexp(qlog(qm(qc(L[i, j]), L[:, j]))*g))
    return world(L)

def keyed(add, pz, sk, GKR):
    """Clips posed by hand."""
    ST = pz(h=.955, hip=(4, 0, 0), spine=(3, 0, 0), neck=(2, 0, 0), armL=(16, 60, 5), armR=(16, 60, 5), elbowL=28, elbowR=28, footL=(.13, 0, .10, 8, 0), footR=(-.13, 0, -.10, 10, 0))
    end = lambda c, m='floor': settle(sk, *c, m)
    # header: gather, take off, arch in the air, snap through at .40 s, land
    air = dict(footL=None, footR=None)
    add('header', end(pz.clip([(0, pz(ST, h=.80, hip=(18, 0, 0), spine=(12, 0, 0), chest=(8, 0, 0), armL=(50, 165, 0), armR=(50, 165, 0), elbowL=30, elbowR=30, footL=(.13, 0, .08, 6, 12), footR=(-.13, 0, -.08, 8, 12))),
        (.14, pz(ST, **air, h=1.12, hip=(-4, 0, 0), spine=(-6, 0, 0), chest=(-8, 0, 0), armL=(85, 60, 0), armR=(85, 60, 0), elbowL=70, elbowR=70, legL=(4, 5, 0), legR=(-6, 5, 0), kneeL=12, kneeR=18, ankleL=40, ankleR=40)),
        (.31, pz(ST, **air, h=1.42, hip=(-14, 0, 0), spine=(-14, 0, 0), chest=(-16, 0, 0), neck=(-12, 0, 0), head=(-14, 0, 0), armL=(80, 85, 0), armR=(80, 85, 0), elbowL=80, elbowR=80, legL=(-22, 8, 0), legR=(-30, 8, 0), kneeL=62, kneeR=74, ankleL=35, ankleR=35)),
        (.40, pz(ST, **air, h=1.44, hip=(12, 0, 0), spine=(16, 0, 0), chest=(14, 0, 0), neck=(16, 0, 0), head=(8, 0, 0), armL=(55, 125, 0), armR=(55, 125, 0), elbowL=75, elbowR=75, legL=(28, 8, 0), legR=(18, 8, 0), kneeL=32, kneeR=40, ankleL=30, ankleR=30)),
        (.52, pz(ST, **air, h=1.30, hip=(16, 0, 0), spine=(18, 0, 0), chest=(12, 0, 0), neck=(10, 0, 0), armL=(48, 110, 0), armR=(48, 110, 0), elbowL=50, elbowR=50, legL=(30, 7, 0), legR=(10, 7, 0), kneeL=30, kneeR=30, ankleL=25, ankleR=25)),
        (.66, pz(ST, h=.86, hip=(18, 0, 0), spine=(14, 0, 0), armL=(50, 80, 0), armR=(50, 80, 0), elbowL=35, elbowR=35, footL=(.15, 0, .14, 6, 0), footR=(-.15, 0, -.06, 8, 8))),
        (.90, ST)])))
    # trap: meet the ball with the inside of a raised foot and give with it, touched at .18 s
    add('trap', end(pz.clip([(0, ST), (.18, pz(ST, h=.93, hip=(2, 8, -6), at=(.05, 0), spine=(8, 0, 4), armL=(42, 80, 0), armR=(48, 75, 0), elbowL=40, elbowR=35, neck=(12, 0, 0), footL=(.10, 0, 0, 10, 0), footR=(-.15, .10, .34, 58, -8))),
        (.34, pz(ST, h=.91, hip=(6, 2, -4), at=(.05, 0), spine=(8, 0, 3), armL=(36, 75, 0), armR=(38, 70, 0), elbowL=38, elbowR=36, neck=(12, 0, 0), footL=(.10, 0, 0, 10, 0), footR=(-.14, .04, .12, 40, 0))), (.55, ST)])))
    # standing tackle: lunge in, stab the right boot through the ball at .20 s
    add('tackle', end(pz.clip([(0, pz(ST, h=.90, hip=(10, 0, 0), spine=(8, 0, 0))), (.10, pz(ST, h=.84, hip=(8, -6, 0), at=(.02, .05), spine=(10, 0, 0), armL=(55, 50, 0), armR=(45, 120, 0), elbowL=45, elbowR=45, footL=(.12, 0, .06, 14, 6), footR=(-.12, .13, .22, 10, -6))),
        (.20, pz(ST, h=.72, hip=(2, -16, -4), at=(.03, .14), spine=(14, -6, 0), chest=(6, 0, 0), armL=(62, 62, 0), armR=(58, 118, 0), elbowL=35, elbowR=35, neck=(8, 0, 0), footL=(.12, 0, -.12, 26, 18), footR=(-.10, .035, .74, 22, -14))),
        (.32, pz(ST, h=.72, hip=(8, -14, -4), at=(.03, .20), spine=(18, -4, 0), chest=(6, 0, 0), armL=(55, 62, 0), armR=(52, 112, 0), elbowL=40, elbowR=40, neck=(6, 0, 0), footL=(.12, .0, -.14, 26, 30), footR=(-.10, 0, .70, 18, 0))),
        (.55, pz(ST, h=.93, at=(0, .06)))])))
    # throw-in: the hold is the first frame, the ball leaves the hands at .30 s
    over = pz(ST, h=.95, hip=(-4, 0, 0), spine=(-6, 0, 0), chest=(-8, 0, 0), neck=(6, 0, 0), armL=(158, 38, 0), armR=(158, 38, 0), elbowL=82, elbowR=82, footL=(.12, 0, .20, 6, 0), footR=(-.12, 0, -.20, 12, 8))
    add('throw_in', end(pz.clip([(0, over), (.16, pz(over, h=.93, hip=(-10, 0, 0), spine=(-14, 0, 0), chest=(-16, 0, 0), armL=(166, 35, 0), armR=(166, 35, 0), elbowL=104, elbowR=104, footR=(-.12, 0, -.20, 12, 14))),
        (.30, pz(over, h=.94, at=(0, .10), hip=(8, 0, 0), spine=(10, 0, 0), chest=(10, 0, 0), neck=(-6, 0, 0), armL=(142, 22, 0), armR=(142, 22, 0), elbowL=26, elbowR=26, footR=(-.12, 0, -.20, 12, 34))),
        (.44, pz(over, h=.92, at=(0, .14), hip=(16, 0, 0), spine=(20, 0, 0), chest=(14, 0, 0), neck=(-14, 0, 0), armL=(78, 18, 0), armR=(78, 18, 0), elbowL=22, elbowR=22, footR=(-.12, 0, -.20, 12, 42))), (.80, pz(ST, footL=(.12, 0, .20, 6, 0), footR=(-.12, 0, -.20, 12, 8)))])))
    # goalkeeper: ball held to the chest, overarm throw released at .40 s
    hold = pz(ST, spine=(5, 0, 0), armL=(30, -8, -18), armR=(30, -8, -18), elbowL=98, elbowR=98); add('gk_hold', pz.clip([(0, hold), (.6, pz(hold, h=.95)), (1.2, hold)], True), True)
    add('gk_throw', end(pz.clip([(0, hold), (.20, pz(ST, h=.92, hip=(-4, -34, 0), spine=(-4, -16, 0), chest=(-4, -14, 0), neck=(0, 30, 0), head=(0, 20, 0), armL=(84, 40, 0), armR=(96, 128, 0), elbowL=18, elbowR=64, footL=(.10, .10, .34, 4, -10), footR=(-.12, 0, -.16, 34, 0))),
        (.32, pz(ST, h=.90, at=(0, .12), hip=(2, 6, 0), spine=(4, 4, 0), chest=(4, 8, 0), armL=(66, 95, 0), armR=(148, 92, 0), elbowL=50, elbowR=70, footL=(.10, 0, .46, 4, 0), footR=(-.12, 0, -.18, 34, 26))),
        (.40, pz(ST, h=.90, at=(0, .20), hip=(8, 22, 0), spine=(10, 10, 0), chest=(6, 10, 0), neck=(-6, -20, 0), armL=(50, 130, 0), armR=(146, 44, 0), elbowL=60, elbowR=14, footL=(.10, 0, .46, 4, 0), footR=(-.12, 0, -.18, 30, 44))),
        (.56, pz(ST, h=.88, at=(0, .26), hip=(14, 34, 0), spine=(18, 12, 0), chest=(8, 8, 0), neck=(-12, -24, 0), armL=(45, 150, 0), armR=(70, 8, 0), elbowL=55, elbowR=20, footL=(.10, 0, .46, 4, 0), footR=(-.12, .10, -.10, 20, 50))), (.90, pz(ST, at=(0, .20), footL=(.13, 0, .34, 8, 0), footR=(-.13, 0, .12, 10, 0)))])))
    # dives to the player's right. Second half of the state is the landing; 'down' then gets him up
    reach = dict(neck=(-10, 0, 8), head=(-8, 0, 8), elbowL=10, elbowR=8, ankleL=35, ankleR=35, **air)
    for n, top, late in (('gk_dive_low', .44, .13), ('gk_dive_high', 1.28, .13)):
        hi = top > 1; push = pz(GKR, h=.66 if not hi else .72, at=(-.16, .03), hip=(16, 0, 22), spine=(6, 0, 10), armL=(80, 60, 0), armR=(86, 78, 0), elbowL=60, elbowR=50, footL=(.34, 0, 0, 12, 16), footR=(-.36, 0, .04, 24, 6))
        fly = pz(GKR, h=top*.86, at=(-.10, 0), hip=(4, 0, 56), spine=(-4, 0, 6), chest=(-6, 0, 4), armL=(160, 50, 0), armR=(168, 80, 0), legL=(12, 16, 0), legR=(-6, -2, 0), kneeL=34, kneeR=22, **reach)
        full = pz(fly, h=top, at=(-.04, 0), hip=(2, 0, 80 if not hi else 70), spine=(-4, 0, 0), chest=(-10, 0, 2), armL=(172, 50, 0), armR=(176, 80, 0), legL=(4, 18, 0), legR=(-8, -2, 0), kneeL=46, kneeR=14)
        land = pz(full, h=.26, at=(.02, 0), hip=(4, 0, 90), spine=(0, 0, -2), chest=(-4, 0, -2), armL=(156, 40, 0), armR=(174, 60, 0), legL=(26, 16, 0), legR=(4, 0, 0), kneeL=56, kneeR=24)
        rest = pz(land, h=.25, hip=(8, 0, 90), spine=(8, 0, -2), chest=(4, 0, -2), neck=(4, 0, -12), head=(0, 0, -6), armL=(112, 14, 0), armR=(150, 20, 0), elbowL=50, elbowR=40, legL=(40, 14, 0), legR=(18, 0, 0), kneeL=62, kneeR=40)
        k = [(0, GKR), (.11, push), (.24, fly), (.38, full), (.56, land), (.75, rest)] if not hi else [(0, GKR), (.12, push), (.25, fly), (.40, full), (.70, land), (.85, rest)]; add(n, end(pz.clip(k)))
    # up from a dive: roll to hands and knees while turning back to the pitch, then stand
    kneel = pz(h=.52, at=(.05, 0), hip=(62, -52, 0), spine=(14, 0, 0), chest=(4, 0, 0), neck=(-20, 0, 0), head=(-18, 20, 0), armL=(64, 12, 0), armR=(64, 12, 0), elbowL=6, elbowR=6, legL=(78, 6, 0), legR=(60, 6, 0), kneeL=92, kneeR=78, ankleL=20, ankleR=20)
    lunge = pz(h=.62, at=(.03, 0), hip=(34, -18, 0), spine=(14, 6, 0), chest=(4, 0, 0), neck=(-14, 8, 0), head=(-12, 6, 0), armL=(48, 25, 0), armR=(36, 60, 0), elbowL=40, elbowR=30, footL=(.18, 0, .26, 10, 0), footR=(-.12, 0, -.30, 14, 44))
    add('gk_up', settle(sk, *pz.clip([(0, rest), (.30, kneel), (.62, lunge), (1.0, GKR)]), 'touch', 3))
    # running celebration (upper body only is used) and a jumping one
    wide = pz(ST, spine=(-6, 0, 0), chest=(-8, 0, 0), head=(-8, 0, 0), armL=(98, 84, 0), armR=(98, 84, 0), elbowL=12, elbowR=12); add('celebrate_run', pz.clip([(0, pz(wide, spine=(-6, 0, 6), armL=(110, 84, 0), armR=(84, 84, 0))), (.45, pz(wide, spine=(-6, 0, -6), armL=(84, 84, 0), armR=(110, 84, 0))), (.9, pz(wide, spine=(-6, 0, 6), armL=(110, 84, 0), armR=(84, 84, 0)))], True), True)
    up = dict(armL=(164, 70, 0), armR=(168, 60, 0), elbowL=24, elbowR=18); low = pz(ST, h=.82, hip=(16, 0, 0), spine=(8, 0, 0), armL=(70, 40, 0), armR=(74, 40, 0), elbowL=100, elbowR=100, footL=(.15, 0, .06, 8, 0), footR=(-.15, 0, -.04, 8, 0))
    add('celebrate', end(pz.clip([(0, low), (.16, pz(ST, **air, **up, h=1.12, spine=(-8, 0, 0), chest=(-8, 0, 0), head=(-10, 0, 0), legL=(0, 6, 0), legR=(-4, 6, 0), kneeL=10, kneeR=16, ankleL=38, ankleR=38)), (.32, pz(ST, **air, **up, h=1.26, spine=(-10, 0, 0), chest=(-10, 0, 0), head=(-12, 0, 0), legL=(-10, 8, 0), legR=(-16, 8, 0), kneeL=48, kneeR=62, ankleL=35, ankleR=35)),
        (.50, pz(ST, **air, **up, h=1.08, spine=(-4, 0, 0), chest=(-6, 0, 0), legL=(8, 6, 0), legR=(0, 6, 0), kneeL=18, kneeR=18, ankleL=30, ankleR=30)), (.64, low), (.80, low)], True)), True)
    add('dejected', pz.clip([(0, pz(ST, h=.95, spine=(12, 0, 0), chest=(8, 0, 0), neck=(18, 0, 0), head=(14, 0, 0), armL=(38, 95, -40), armR=(38, 95, -40), elbowL=88, elbowR=88)), (1.2, pz(ST, h=.94, spine=(15, 0, 0), chest=(10, 0, 0), neck=(20, 0, 0), head=(16, 4, 0), armL=(38, 95, -40), armR=(38, 95, -40), elbowL=88, elbowR=88)), (2.4, pz(ST, h=.95, spine=(12, 0, 0), chest=(8, 0, 0), neck=(18, 0, 0), head=(14, 0, 0), armL=(38, 95, -40), armR=(38, 95, -40), elbowL=88, elbowR=88))], True), True)
    # wrong-footed: weight on the heels, arms out for balance
    add('stumble', end(pz.clip([(0, pz(ST, h=.90, hip=(4, 0, 0))), (.14, pz(ST, h=.82, hip=(-10, 14, 14), at=(-.06, -.06), spine=(4, 10, -16), chest=(0, 8, -8), armL=(96, 78, 0), armR=(62, 112, 0), elbowL=28, elbowR=44, footL=(.26, .06, .16, 4, -14), footR=(-.22, 0, -.04, 22, 0))),
        (.32, pz(ST, h=.78, hip=(22, 6, -12), at=(.03, -.02), spine=(16, -8, 10), armL=(60, 100, 0), armR=(100, 74, 0), elbowL=40, elbowR=30, footL=(.24, 0, .24, 6, 0), footR=(-.26, .03, -.22, 20, 26))), (.52, pz(ST, h=.90, hip=(10, 0, 0)))])))
    # skills, right foot, about half a second each; the ball sits around (0, 0, .5)
    B = pz(ST, h=.90, hip=(8, 0, 0), spine=(8, 0, 0), neck=(6, 0, 0), armL=(34, 70, 0), armR=(34, 70, 0), elbowL=48, elbowR=48, footL=(.12, 0, 0, 8, 0), footR=(-.13, 0, -.12, 8, 6))
    add('stepover', end(pz.clip([(0, B), (.12, pz(B, h=.88, hip=(8, 14, -6), spine=(8, -8, 0), armL=(50, 75, 0), footR=(.06, .14, .42, -14, 18))), (.24, pz(B, h=.87, hip=(8, -6, -4), spine=(8, 6, 4), armL=(44, 75, 0), armR=(52, 80, 0), footR=(-.06, .16, .70, 6, 10))), (.36, pz(B, h=.82, hip=(10, -20, 10), at=(-.12, .02), spine=(8, 14, -8), armR=(58, 80, 0), footR=(-.42, .0, .34, 24, 0))), (.52, pz(B, h=.88, at=(-.03, 0)))])))
    add('cut', end(pz.clip([(0, B), (.12, pz(B, h=.84, hip=(8, -14, 12), at=(-.05, 0), spine=(8, 14, -10), armL=(64, 80, 0), armR=(40, 90, 0), footR=(-.34, .05, .26, 20, 0))), (.26, pz(B, h=.80, hip=(10, 22, -10), at=(.05, 0), spine=(10, -10, 6), armL=(46, 100, 0), armR=(66, 70, 0), footR=(-.02, .04, .46, 40, 0))), (.46, pz(B, h=.88, hip=(8, 14, 0)))])))
    add('roll', end(pz.clip([(0, B), (.10, pz(B, h=.90, footR=(-.16, .24, .44, 6, -4))), (.26, pz(B, h=.88, hip=(8, 12, -6), spine=(8, -8, 4), armL=(50, 78, 0), armR=(48, 78, 0), footR=(.16, .23, .42, -6, 8))), (.36, pz(B, h=.88, footR=(.02, .04, .16, 4, 0))), (.48, B)])))
    add('dragback', end(pz.clip([(0, B), (.11, pz(B, h=.88, hip=(2, 0, 0), spine=(10, 0, 0), armL=(48, 70, 0), armR=(48, 70, 0), footR=(-.06, .24, .58, 4, -6))), (.28, pz(B, h=.84, hip=(16, 0, 0), spine=(14, 0, 0), armL=(56, 90, 0), armR=(56, 90, 0), footR=(-.08, .20, -.04, 4, 22))), (.40, pz(B, h=.86, footR=(-.13, 0, -.34, 10, 24))), (.54, B)])))
