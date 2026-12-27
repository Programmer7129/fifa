"""The player skeleton (22 joints), its rest pose from the MakeHuman base mesh, and retargeting onto it.
Model space is glTF's: facing +Z, y up, the player's left is +X, metres, soles at y = 0."""
import json, os
import numpy as np
from lib import *

JOINTS = [('Hips', None), ('Spine', 'Hips'), ('Chest', 'Spine'), ('Neck', 'Chest'), ('Head', 'Neck')]
for s in 'LR':
    JOINTS += [('Shoulder.'+s, 'Chest'), ('UpperArm.'+s, 'Shoulder.'+s), ('ForeArm.'+s, 'UpperArm.'+s), ('Hand.'+s, 'ForeArm.'+s),
               ('Thigh.'+s, 'Hips'), ('Shin.'+s, 'Thigh.'+s), ('Foot.'+s, 'Shin.'+s), ('Toe.'+s, 'Foot.'+s)]
NAMES = [n for n, _ in JOINTS]; ID = {n: i for i, n in enumerate(NAMES)}; PARENT = [-1 if p is None else ID[p] for _, p in JOINTS]; NJ = len(JOINTS)
MIRROR = [ID[n[:-1] + {'L': 'R', 'R': 'L'}[n[-1]]] if n[-2:] in ('.L', '.R') else ID[n] for n in NAMES]
BOOT = 0.022  # sole thickness added under the bare foot

class Body:
    """MakeHuman base mesh with the macro targets of a young athletic man (an average of its three base heads)."""
    def __init__(self, d, height=1.80):
        V, G, g = [], {}, None
        for l in open(os.path.join(d, 'base.obj')):
            if l.startswith('v '): V.append([float(x) for x in l.split()[1:4]])
            elif l.startswith('g '): g = l.split()[1]
            elif l.startswith('f '): G.setdefault(g, []).append([int(t.split('/')[0])-1 for t in l.split()[1:]])
        V = np.array(V)
        for f, w in TARGETS:
            for l in open(os.path.join(d, 'targets', 'macrodetails', f + '.target')):
                a = l.split()
                if len(a) == 4 and a[0] != '#': V[int(a[0])] += w * np.array([float(x) for x in a[1:]])
        self.faces = G['body']; b = np.unique(np.concatenate([np.ravel(f) for f in G['body']])); lo, hi = V[b].min(0), V[b].max(0)
        self.k = height / (hi[1]-lo[1]); V = V * self.k; V[:, 1] -= lo[1]*self.k - BOOT; V[:, 2] -= 0.0; self.V = V
        self.sk = json.load(open(os.path.join(d, 'default.mhskel'))); self.w = json.load(open(os.path.join(d, 'default_weights.mhw')))['weights']
    def at(self, bone, end='head'): return self.V[self.sk['joints'][self.sk['bones'][bone][end]]].mean(0)

TARGETS = [('caucasian-male-young', 1/3), ('african-male-young', 1/3), ('asian-male-young', 1/3),
           ('universal-male-young-maxmuscle-averageweight', .35), ('universal-male-young-maxmuscle-minweight', .35),
           ('proportions/male-young-averagemuscle-averageweight-idealproportions', .6)]
MH = {'Spine': 'spine04', 'Chest': 'spine02', 'Neck': 'neck01', 'Head': 'head', 'Shoulder': 'clavicle', 'UpperArm': 'upperarm01', 'ForeArm': 'lowerarm01', 'Hand': 'wrist', 'Thigh': 'upperleg01', 'Shin': 'lowerleg01', 'Foot': 'foot', 'Toe': 'toe1-1'}

def rest_joints(body):
    P = np.zeros((NJ, 3))
    for n, i in ID.items():
        b, s = (n.split('.') + [''])[:2]
        if n == 'Hips': P[i] = [0, (body.at('upperleg01.L')[1]) + .015, body.at('upperleg01.L')[2]]
        else: P[i] = body.at(MH[b] + ('.' + s if s else ''))
        if b == 'Toe': P[i, 0] = body.at('foot.'+s)[0]*.93; P[i, 1] = BOOT + .02
    P[[0, 1, 2, 3, 4], 0] = 0
    for i in range(NJ):  # exactly symmetric
        m = MIRROR[i]
        if m > i: a = (P[i] + P[m]*[-1, 1, 1])/2; P[i] = a; P[m] = a*[-1, 1, 1]
    return P

class Skel:
    def __init__(self, P):
        self.P = P; self.off = np.array([P[i] - (P[p] if p >= 0 else 0) for i, p in enumerate(PARENT)])
        self.child = {i: next((j for j in range(NJ) if PARENT[j] == i), None) for i in range(NJ)}; self.hip = P[0, 1]
    def fk(self, hips, W):
        """World rotations + hip position to joint positions."""
        X = np.zeros(W.shape[:-1] + (3,)); X[..., 0, :] = hips
        for i in range(1, NJ): X[..., i, :] = X[..., PARENT[i], :] + qr(W[..., PARENT[i], :], self.off[i])
        return X

# target joint -> source joint, for the two kinds of source
CMU = {'Hips': 'Hips', 'Spine': 'Spine', 'Chest': 'Spine1', 'Neck': 'Neck1', 'Head': 'Head', 'Shoulder': 'Shoulder', 'UpperArm': 'Arm', 'ForeArm': 'ForeArm', 'Hand': 'Hand', 'Thigh': 'UpLeg', 'Shin': 'Leg', 'Foot': 'Foot', 'Toe': 'ToeBase'}
UAL1 = {'Hips': 'DEF-hips', 'Spine': 'DEF-spine.001', 'Chest': 'DEF-spine.003', 'Neck': 'DEF-neck', 'Head': 'DEF-head', 'Shoulder': 'DEF-shoulder', 'UpperArm': 'DEF-upper_arm', 'ForeArm': 'DEF-forearm', 'Hand': 'DEF-hand', 'Thigh': 'DEF-thigh', 'Shin': 'DEF-shin', 'Foot': 'DEF-foot', 'Toe': 'DEF-toe'}
UAL2 = {'Hips': 'pelvis', 'Spine': 'spine_01', 'Chest': 'spine_03', 'Neck': 'neck_01', 'Head': 'Head', 'Shoulder': 'clavicle', 'UpperArm': 'upperarm', 'ForeArm': 'lowerarm', 'Hand': 'hand', 'Thigh': 'thigh', 'Shin': 'calf', 'Foot': 'foot', 'Toe': 'ball'}
def names_for(kind):
    m = {'cmu': CMU, 'ual1': UAL1, 'ual2': UAL2}[kind]; out = []
    for n in NAMES:
        b, s = (n.split('.') + [''])[:2]; k = m[b]
        if s: k = ({'L': 'Left', 'R': 'Right'}[s] + k) if kind == 'cmu' else k + ('.' + s if kind == 'ual1' else '_' + s.lower())
        out.append(k)
    return out

LIMBS = {'UpperArm': 'ForeArm', 'ForeArm': 'Hand', 'Thigh': 'Shin', 'Shin': 'Foot'}
def retarget(sk, kind, W, X, restW, restP, ids):
    """World-space rotation deltas from the source's rest pose, applied to our rest pose after lining the limbs up with the source's."""
    D = qm(W[:, ids], qc(restW[ids])[None]); out = np.zeros_like(D); inv = np.zeros((NJ, 4)); inv[:] = [0, 0, 0, 1]
    for n, i in ID.items():
        b, s = (n.split('.') + [''])[:2]
        if b in LIMBS:
            c = ID[LIMBS[b] + '.' + s]; inv[i] = qarc(sk.P[c]-sk.P[i], restP[ids[c]]-restP[ids[i]])
        if b == 'Hand': inv[i] = inv[ID['ForeArm.'+s]]
        out[:, i] = qm(D[:, i], inv[i])
    hipsrc = restP[ids[ID['Thigh.L']]][1] - min(restP[ids[ID['Foot.L']]][1], restP[ids[ID['Foot.R']]][1]); hipdst = sk.P[ID['Thigh.L']][1]-sk.P[ID['Foot.L']][1]; k = hipdst/hipsrc
    mid = (X[:, ids[ID['Thigh.L']]] + X[:, ids[ID['Thigh.R']]])/2
    hips = mid*k; t = (sk.P[ID['Thigh.L']] + sk.P[ID['Thigh.R']])/2 - sk.P[0]; hips = hips - qr(out[:, 0], t)
    return hips, out

def from_bvh(sk, path, fps=60):
    b = BVH(path); st = max(1, int(round(1/b.dt/fps))); ids = [b.id[n] for n in names_for('cmu')]; I = np.zeros((len(b.names), 4)); I[:, 3] = 1
    h, W = retarget(sk, 'cmu', b.rot[1::st], b.pos[1::st], I, b.rest, ids); return h, W
def from_glb(sk, g, kind, clip, fps=60):
    ids = [g.name[n] for n in names_for(kind)]; rw, rp = g.rest(); W, X = g.clip(clip, fps)
    return retarget(sk, kind, W, X, rw, rp, ids)
