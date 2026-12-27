"""Clip editing on our skeleton. A clip is (hips, W): hip positions (n, 3) and world rotation deltas from the rest pose (n, 22, 4)."""
import numpy as np
from skeleton import *

I4 = np.array([0, 0, 0, 1.]); X, Y, Z = np.eye(3)
DESC = {i: [i] for i in range(NJ)}
for j in range(NJ-1, 0, -1):
    p = j
    while PARENT[p] >= 0: p = PARENT[p]; DESC[p].append(j)
def local(W): L = W.copy(); L[:, 1:] = qm(qc(W[:, PARENT[1:]]), W[:, 1:]); return L
def world(L):
    W = L.copy()
    for i in range(1, NJ): W[:, i] = qm(W[:, PARENT[i]], L[:, i])
    return W
def mirror(h, W): return h*[-1, 1, 1], W[:, MIRROR]*[1, -1, -1, 1]
def turn(h, W, yaw): q = qaxis(Y, yaw); return qr(q, h), qm(q, W)
def bend(W, joint, q, only=None):
    """Rotate a joint and all it carries by a world-space rotation (one per frame, or one for all)."""
    W = W.copy(); q = np.broadcast_to(q, (len(W), 4)) if np.ndim(q) == 1 else q
    for i in DESC[ID[joint]]:
        if only is None or i not in only: W[:, i] = qm(q, W[:, i])
    return W
def deg(axis, d): return qaxis(axis, np.radians(d))
def resample(h, W, t):
    t = np.clip(np.asarray(t, float), 0, len(h)-1); i = np.minimum(t.astype(int), len(h)-2); f = t-i
    return h[i]*(1-f[:, None]) + h[i+1]*f[:, None], qlerp(W[i], W[i+1], f)
def cyc(a, t):
    """Sample a periodic array of n frames at phase t (0..1)."""
    n = len(a); u = (np.asarray(t, float) % 1)*n; i = u.astype(int) % n; f = u-np.floor(u); b = a[(i+1) % n]
    return qlerp(a[i], b, f) if a.shape[-1] == 4 else a[i] + (b-a[i])*f.reshape((-1,)+(1,)*(a.ndim-1))
def mix(a, b, t): return a[0]*(1-t) + b[0]*t, qlerp(a[1], b[1], np.full(len(a[1]), float(t)))
def gain(W, joints, g, periodic=True):
    """Scale how far a joint swings either side of its average."""
    L = local(W)
    for n in joints:
        i = ID[n]; q = L[:, i]*np.where((L[:, i] @ L[0, i])[:, None] < 0, -1, 1); m = qn(q.mean(0)); L[:, i] = qm(m, qexp(qlog(qm(qc(m), q))*g))
    return world(L)

def to_loop(sk, h, W, n=40):
    """Average the full cycles in a take into one clean, symmetric loop of n frames. Phase 0 is the right foot furthest forward."""
    P = sk.fk(h, W); d = h[-1]-h[0]; h, W = turn(h, W, -np.arctan2(d[0], d[2])); P = sk.fk(h, W); z = P[:, ID['Foot.R'], 2]-P[:, ID['Foot.L'], 2]; ev = []
    for t in range(2, len(z)-2):
        if z[t] > .25 and z[t] == z[max(0, t-12):t+13].max(): ev.append(t)
    out = []; dist = []
    for a, b in zip(ev, ev[1:]):
        t = np.linspace(a, b, n+1); hh, ww = resample(h, W, t); dist.append(hh[-1, 2]-hh[0, 2]); f = np.linspace(0, 1, n+1)[:, None]
        yaw = np.arctan2(hh[-1, 0]-hh[0, 0], hh[-1, 2]-hh[0, 2]); hh, ww = turn(hh, ww, -yaw); hh = hh-hh[0]*[1, 0, 1]; hh = hh-f*(hh[-1]-hh[0])
        fix = qm(ww[0], qc(ww[-1])); ww = qm(qexp(qlog(fix)*f[..., None]), ww); out.append((hh[:-1], ww[:-1]))
    if not out: raise ValueError('no full cycle')
    H = np.mean([o[0] for o in out], 0); Q = out[0][1]
    for k, o in enumerate(out[1:]): Q = qlerp(Q, o[1], np.full(len(Q), 1/(k+2)))
    return symmetric(H, Q) + (float(np.mean(dist)), (ev[-1]-ev[0])/(len(ev)-1)/60)
def symmetric(H, Q):
    n = len(H); mh, mq = mirror(np.roll(H, -n//2, 0), np.roll(Q, -n//2, 0)); H = (H+mh)/2; H -= H.mean(0)*[1, 0, 1]; return H, qlerp(Q, mq, np.full(n, .5))

# ---------- feet ----------
HEEL, BALL, TIP = {}, {}, {}
def sole(sk):
    """Contact points under the boot, relative to the ankle (heel, ball) and to the toe joint (tip)."""
    for s, x in (('L', 1), ('R', -1)):
        A, T = sk.P[ID['Foot.'+s]], sk.P[ID['Toe.'+s]]; HEEL[s] = np.array([0, -A[1], -.055]); BALL[s] = np.array([T[0]-A[0], -A[1], T[2]-A[2]]); TIP[s] = np.array([0, -T[1], .075])
def lowest(sk, P, W, s):
    f, t = ID['Foot.'+s], ID['Toe.'+s]; h = P[..., f, :]+qr(W[..., f, :], HEEL[s]); b = P[..., t, :]+[0, TIP[s][1], 0]; e = P[..., t, :]+qr(W[..., t, :], TIP[s]); return h, b, e
def ik(sk, hips, W, s, ankle, foot=None):
    """Two-bone leg solve. Keeps the knee's own plane, returns new world rotations."""
    W = W.copy(); a, b, c = ID['Thigh.'+s], ID['Shin.'+s], ID['Foot.'+s]; H = hips + qr(W[:, 0], sk.off[a]); u, v = sk.off[b], sk.off[c]; l1, l2 = np.linalg.norm(u), np.linalg.norm(v)
    K = H+qr(W[:, a], u); F = K+qr(W[:, b], v); d = ankle-H; D = np.linalg.norm(d, axis=1); D2 = np.clip(D, .25, (l1+l2)*.997); dn = d/D[:, None]
    pole = K-(H+F)/2; ref = qr(W[:, a], Z); k = np.linalg.norm(pole, axis=1); pole = np.where((k < .06)[:, None], pole + ref*(.06-k)[:, None], pole); pole -= dn*np.sum(pole*dn, 1)[:, None]; pole /= np.linalg.norm(pole, axis=1, keepdims=True)
    ca = np.clip((l1*l1+D2*D2-l2*l2)/(2*l1*D2), -1, 1); K2 = H+dn*(l1*ca)[:, None]+pole*(l1*np.sqrt(1-ca*ca))[:, None]; F2 = H+dn*D2[:, None]
    W[:, a] = qm(qarc(K-H, K2-H), W[:, a]); W[:, b] = qm(qarc(F-K, F2-K2), W[:, b])
    if foot is not None: W[:, c] = foot
    return W
def smooth_cyc(a, k=2):
    for _ in range(k): a = (np.roll(a, 1, 0)+2*a+np.roll(a, -1, 0))/4
    return a
def pitch_of(q): v = qr(q, Z); return np.arcsin(np.clip(v[..., 1], -1, 1))  # + is toes up

def stride(sk, h, W, S, td, to, reach=.985, up=0, fwd=0, maxoff=58):
    """Make the stance foot of a loop stay put: over phase td..to the contact point moves back at exactly S metres a cycle with the sole
    on the ground. What the source foot did differently is faded out through the swing, so the foot path stays smooth.
    up / fwd: raise the hips, or move the middle of the stance forward, in metres. maxoff: steepest foot at toe-off, in degrees."""
    n = len(h); h = h.copy(); h[:, 1] += up; W = W.copy(); ph = np.arange(n)/n; plan = {}
    for s, off in (('R', 0.), ('L', .5)):
        f, t = ID['Foot.'+s], ID['Toe.'+s]; P = sk.fk(h, W); q = W[:, f].copy(); u = ((ph-off-td) % 1)/(to-td); on = u <= 1+1e-9; L = BALL[s][2]-HEEL[s][2]
        near = np.minimum(1, np.minimum((ph-off-to) % 1, (off+td-ph) % 1)*-8+1.0); near = np.where(on, 1, np.clip(near, 0, 1)); ex = np.maximum(-pitch_of(q)-np.radians(maxoff), 0)*near; q = qm(qaxis(np.cross(qr(q, Z), Y), ex), q)
        ball = P[:, f]+qr(q, BALL[s]); mid = cyc(ball, [off+(td+to)/2])[0]+[0, 0, fwd]; x = ball[on, 0].mean()
        def goal(p, q):  # ankle position for a planted foot at phase p with orientation q
            B = np.array([x, 0, mid[2]-S*(p-(to-td)/2)]); pt = pitch_of(q)
            return B-[0, 0, L]-qr(q, HEEL[s]) if pt > 0 else B-[0, BALL[s][1]-sk.off[t][1], 0]-qr(q, sk.off[t])  # heel edge, then the ball rolls under the toe joint
        A = P[:, f]; e = np.array([goal(u[i]*(to-td), q[i])-A[i] if on[i] else np.zeros(3) for i in range(n)])
        qa, qb = cyc(q, [off+td])[0], cyc(q, [off+to])[0]; ea = goal(0, qa)-cyc(A, [off+td])[0]; eb = goal(to-td, qb)-cyc(A, [off+to])[0]
        d = .004; sl = lambda p, c: ((goal(np.clip(c+d, 0, to-td), cyc(q, [off+td+min(c+d, to-td)])[0])-cyc(A, [off+td+min(c+d, to-td)])[0])-(goal(max(c-d, 0), cyc(q, [off+td+max(c-d, 0)])[0])-cyc(A, [off+td+max(c-d, 0)])[0]))/(min(c+d, to-td)-max(c-d, 0))
        sw = 1-(to-td); w = np.clip(((ph-off-to) % 1)/sw, 0, 1)[:, None]; hm = lambda x, m: np.where(x < 1, (2*x**3-3*x**2+1) + (x**3-2*x**2+x)*0, 0); half = .55
        ma, mb = np.clip(sl(0, 0)*sw*half, -.5, .5), np.clip(sl(0, to-td)*sw*half, -.5, .5); x1, x2 = np.minimum(w/half, 1), np.minimum((1-w)/half, 1)
        fade = hm(x1, 0)*eb + (x1**3-2*x1**2+x1)*mb + hm(x2, 0)*ea - (x2**3-2*x2**2+x2)*ma; g = A+np.where(on[:, None], e, fade)
        flat = qm(qarc(qr(q, Z), qn3(qr(q, Z)*[1, 0, 1])), q); k = np.where(on, 1, np.clip(1-((ph-off-to) % 1)/.16, 0, 1)); k = k*k*(3-2*k)*np.clip(-pitch_of(q)/.05, 0, 1); tq = qlerp(q, flat, k)
        need = -np.minimum(np.minimum(qr(q, HEEL[s])[:, 1], qr(q, sk.off[t])[:, 1]+TIP[s][1]), qr(q, sk.off[t])[:, 1]+qr(tq, TIP[s])[:, 1]); clear = .035*np.clip(np.minimum(w, 1-w)[:, 0]*5, 0, 1); g[:, 1] = np.where(on, g[:, 1], np.maximum(g[:, 1], need+clear)); plan[s] = (g, on, q, tq)
    lim = lambda s: (np.linalg.norm(sk.off[ID['Shin.'+s]])+np.linalg.norm(sk.off[ID['Foot.'+s]]))*reach
    for _ in range(12):  # hips may not be further from a planted ankle than the leg is long
        over = np.zeros(n)
        for s, (g, on, q, tq) in plan.items():
            H = h+qr(W[:, 0], sk.off[ID['Thigh.'+s]]); hz = np.hypot(g[:, 0]-H[:, 0], g[:, 2]-H[:, 2]); top = g[:, 1]+np.sqrt(np.maximum(lim(s)**2-hz**2, .01)); over = np.maximum(over, np.where(on, H[:, 1]-top, 0))
        if over.max() < 1e-4: break
        h[:, 1] -= np.maximum(smooth_cyc(over, 4), over*.5)
    for s, (g, on, q, tq) in plan.items(): W = ik(sk, h, W, s, g, q); W[:, ID['Toe.'+s]] = tq
    return h, W
def qn3(v): return v/np.linalg.norm(v, axis=-1, keepdims=True)

def slide_report(sk, h, W, S, T):
    """World speed of whatever part of the boot is on the ground, for a loop that covers S metres in T seconds."""
    n = len(h); P = sk.fk(h, W); out = []
    for s in 'RL':
        pts = np.stack(lowest(sk, P, W, s), 1); low = pts[..., 1].min(1); k = pts[..., 1].argmin(1); v = (np.roll(pts, -1, 0)-pts)*n/T; v[..., 2] += S/T; sp = np.hypot(v[..., 0], v[..., 2])[np.arange(n), k]; on = (low < .006) & (np.roll(low, -1) < .006); out.append((on.mean(), sp[on].mean() if on.any() else np.nan, sp[on].max() if on.any() else np.nan, low.min()))
    return out
