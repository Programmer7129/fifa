"""Writes a plain glTF 2.0 binary: one skin, several skinned meshes, named clips. No extensions, so any tool opens it."""
import json, struct
import numpy as np

class Writer:
    def __init__(self): self.bin = b''; self.views = []; self.acc = []
    def view(self, b, target=None):
        self.bin += b'\0'*(-len(self.bin) % 4); v = dict(buffer=0, byteOffset=len(self.bin), byteLength=len(b)); self.bin += b
        if target: v['target'] = target
        self.views.append(v); return len(self.views)-1
    def add(self, a, kind, ctype, norm=False, target=None, minmax=False):
        T = {5120: 'i1', 5121: 'u1', 5122: 'i2', 5123: 'u2', 5126: 'f4'}[ctype]; a = np.ascontiguousarray(np.asarray(a).astype('<'+T)); r = dict(bufferView=self.view(a.tobytes(), target), componentType=ctype, count=len(a), type=kind)
        if norm: r['normalized'] = True
        if minmax: f = a.reshape(len(a), -1).astype(float); r['min'] = f.min(0).tolist(); r['max'] = f.max(0).tolist()
        self.acc.append(r); return len(self.acc)-1

def write(path, joints, parents, rest, parts, clips, png):
    """joints: names; rest: joint positions in model space (bones have no rest rotation); clips: name -> (times, hip positions, local quats)."""
    w = Writer(); J = len(joints); nodes = [dict(name='Player', children=[])]; base = 1
    for i, n in enumerate(joints): nodes.append(dict(name=n, translation=[round(float(x), 5) for x in rest[i]-(rest[parents[i]] if parents[i] >= 0 else 0)]))
    for i, p in enumerate(parents): (nodes[0] if p < 0 else nodes[base+p]).setdefault('children', []).append(base+i)
    ibm = np.tile(np.eye(4), (J, 1, 1)); ibm[:, 3, :3] = -rest; skin = dict(name='Player', joints=list(range(base, base+J)), skeleton=base, inverseBindMatrices=w.add(ibm.reshape(J, 16), 'MAT4', 5126)); meshes = []
    for name, p in parts.items():
        k = np.argsort(-p['w'], 1)[:, :4]; q = np.take_along_axis(p['w'], k, 1); q[q < .02] = 0; q = q/q.sum(1, keepdims=True); b = np.floor(q*255+.5); b[:, 0] += 255-b.sum(1); k = np.where(b > 0, k, 0)
        n = p['n']/np.maximum(np.linalg.norm(p['n'], axis=1, keepdims=True), 1e-9); ao = np.repeat(np.round(p['ao']*255)[:, None], 4, 1); ao[:, 3] = 255
        at = dict(POSITION=w.add(p['p'], 'VEC3', 5126, target=34962, minmax=True), NORMAL=w.add(n, 'VEC3', 5126, target=34962), TEXCOORD_0=w.add(p['uv'], 'VEC2', 5126, target=34962), COLOR_0=w.add(ao, 'VEC4', 5121, True, 34962), JOINTS_0=w.add(k, 'VEC4', 5121, target=34962), WEIGHTS_0=w.add(b, 'VEC4', 5121, True, 34962))
        meshes.append(dict(name=name, primitives=[dict(attributes=at, indices=w.add(p['i'].reshape(-1), 'SCALAR', 5123, target=34963), material=0)])); nodes.append(dict(name=name, mesh=len(meshes)-1, skin=0)); nodes[0]['children'].append(len(nodes)-1)
    anims = []
    for name, (t, hips, L) in clips.items():
        ti = w.add(t.reshape(-1, 1), 'SCALAR', 5126, minmax=True); s = []; c = []; off = hips
        s.append(dict(input=ti, output=w.add(off, 'VEC3', 5126), interpolation='LINEAR')); c.append(dict(sampler=0, target=dict(node=base, path='translation')))
        for j in range(J): s.append(dict(input=ti, output=w.add(np.clip(np.round(L[:, j]*32767), -32767, 32767), 'VEC4', 5122, True), interpolation='LINEAR')); c.append(dict(sampler=j+1, target=dict(node=base+j, path='rotation')))
        anims.append(dict(name=name, samplers=s, channels=c))
    img = w.view(png)
    j = dict(asset=dict(version='2.0', generator='Terrace XI tools/player/build.py', copyright='CC0 body and library motion; CMU motion capture. See CREDITS.md'), scene=0, scenes=[dict(name='Player', nodes=[0])], nodes=nodes, meshes=meshes, skins=[skin], animations=anims,
             materials=[dict(name='Player', pbrMetallicRoughness=dict(baseColorTexture=dict(index=0), metallicFactor=0, roughnessFactor=.8))], textures=[dict(source=0, sampler=0)], samplers=[dict(magFilter=9729, minFilter=9987)], images=[dict(name='player_atlas', bufferView=img, mimeType='image/png')],
             bufferViews=w.views, accessors=w.acc, buffers=[dict(byteLength=len(w.bin)+(-len(w.bin) % 4))])
    js = json.dumps(j, separators=(',', ':')).encode(); js += b' '*(-len(js) % 4); b = w.bin+b'\0'*(-len(w.bin) % 4)
    with open(path, 'wb') as f: f.write(struct.pack('<4sIII4s', b'glTF', 2, 28+len(js)+len(b), len(js), b'JSON')+js+struct.pack('<I4s', len(b), b'BIN\0')+b)
