#!/usr/bin/env python3
"""Rebuilds src/assets/player.glb from its free sources.

    pip install numpy scipy pillow bpy
    python -I tools/player/build.py --src DIR [--out src/assets/player.glb]

DIR holds:  makehuman/  base.obj, default.mhskel, default_weights.mhw, targets/macrodetails/...   (CC0)
            ual1/, ual2/  the unzipped Quaternius Universal Animation Library 1 and 2, Standard      (CC0)
            cmu/  the BVH takes listed in src/assets/CREDITS.md
src/assets/CREDITS.md says where to download each. Rebuilding overwrites edits made to player.glb by hand."""
import argparse, io, os, sys, tempfile
HERE = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, HERE); sys.dont_write_bytecode = True
import numpy as np
from PIL import Image, ImageDraw
from skeleton import *
from motion import *
import body as B, clips as C, gltf

# keys per second for each clip: fast ones keep 60, slow ones need less
SLOW = {'idle': 10, 'ready': 20, 'gk_ready': 20, 'gk_hold': 10, 'dejected': 10, 'celebrate_run': 20}

def atlas():
    """A plain strip so the model looks right when opened on its own. The game paints one of these per player."""
    im = Image.new('RGB', (512, 512), '#c98d5e'); d = ImageDraw.Draw(im); box = lambda n, c: d.rectangle([B.ATLAS[n][0], B.ATLAS[n][1], B.ATLAS[n][0]+B.ATLAS[n][2]-1, B.ATLAS[n][1]+B.ATLAS[n][3]-1], fill=c)
    for n, c in dict(torso='#0f8f86', sleeveL='#0f8f86', sleeveR='#0f8f86', shortsL='#f3ead2', shortsR='#f3ead2', sock='#0f8f86', boot='#e8602c', face='#c98d5e', skin='#c98d5e', hair='#2e1f17', glove='#f6f3e6', long='#0f8f86', collar='#f3ead2').items(): box(n, c)
    x, y, w, h = B.ATLAS['torso']; d.rectangle([x, y, x+w, y+12], fill='#f3ead2'); x, y, w, h = B.ATLAS['boot']; d.rectangle([x, y+h-10, x+w, y+h], fill='#ffffff')
    for i in range(40, 256, 68): d.rectangle([0, i, 511, i+33], fill='#f3ead2')
    f = io.BytesIO(); im.save(f, 'PNG', optimize=True); return f.getvalue()

def main():
    a = argparse.ArgumentParser(); a.add_argument('--src', required=True); a.add_argument('--out', default=os.path.join(HERE, '..', '..', 'src', 'assets', 'player.glb')); a = a.parse_args()
    bd = Body(os.path.join(a.src, 'makehuman')); sk = Skel(rest_joints(bd)); parts = B.build_parts(bd, sk); clips = C.build_clips(sk, a.src); out = {}
    for n, p in parts.items():  # triangles must wind the way their normals point
        g = np.cross(p['p'][p['i'][:, 1]]-p['p'][p['i'][:, 0]], p['p'][p['i'][:, 2]]-p['p'][p['i'][:, 0]]); bad = np.sum(g*p['n'][p['i']].mean(1), 1) < 0
        if bad.mean() > .5: p['i'] = p['i'][:, ::-1]; bad = ~bad
        p['i'] = p['i'].copy(); print(f'{n:14s} {len(p["p"]):5d} verts {len(p["i"]):5d} tris  {bad.mean()*100:.1f}% wound against their normal')
    for n, (dur, h, W, loop) in clips.items():
        k = max(2, int(round(dur*SLOW.get(n, 60)))+1); ph = np.arange(k)/(k-1)
        if loop: hh, ww = cyc(h, ph), cyc(W, ph)
        else: hh, ww = resample(h, W, ph*(len(h)-1))
        out[n] = (np.arange(k)/(k-1)*round(dur*60)/60, hh, unflip(qn(local(ww))))
    gltf.write(a.out, NAMES, PARENT, sk.P, parts, out, atlas()); print(a.out, round(os.path.getsize(a.out)/1024), 'KB,', len(out), 'clips')
if __name__ == '__main__': main()
