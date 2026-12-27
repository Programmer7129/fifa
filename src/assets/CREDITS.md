# player.glb

One player: a 21-joint skeleton, 13 skinned meshes that share it, and 32 animation clips. `tools/player/build.py` makes it from the sources below. No part of it comes from a commercial game or resembles a real person.

## Sources

| What | From | Licence |
| --- | --- | --- |
| Body shape, joint positions, skin weights | MakeHuman base mesh, default rig and macro targets, github.com/makehumancommunity/makehuman (`makehuman/data`) | CC0 1.0 (MakeHuman LICENSE.md, section C, and the file headers) |
| `idle`, `sprint` | Quaternius, Universal Animation Library (Standard), quaternius.com | CC0 1.0 |
| `slide`, `slide_up` | Quaternius, Universal Animation Library 2 (Standard), quaternius.com | CC0 1.0 |
| `walk` (16_16), `jog` (16_45), `run` (127_08), `kick_shot` (11_01), `kick_pass` (10_05), `fall` (90_16), `get_up` (77_16) | CMU Graphics Lab Motion Capture Database, mocap.cs.cmu.edu, BVH conversion from github.com/una-dinosauria/cmu-mocap | Free to use, including in commercial products; the recordings themselves may not be resold |
| Shirt, shorts, socks, boots, gloves, hair, and every other clip | Made for this game in `tools/player` | Same as the game |

`backpedal` is built from the walk and jog recordings above.

CMU asks for this acknowledgement: the data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217.

## Editing it in Blender

1. Open a new scene and set Output Properties > Frame Rate to **60 fps before importing**. At 24 fps Blender trims the ends of the loops.
2. File > Import > glTF 2.0, and pick `player.glb`. Every clip is an action on the one armature.
3. Edit what you like: the shape of any mesh, or an action's keys. Keep the bone names, the mesh names and the action names. Bone roll and mesh density can change.
4. File > Export > glTF 2.0, format glTF Binary, Animation mode Actions, and save over `src/assets/player.glb`. Under Data > Mesh, keep vertex colours on, since they hold the soft shading.
5. Build as usual. To check it first, run `npx vite` and open `/tools/figure-viewer.html`.

Two things the game relies on. In a kick the ball is struck 0.40 s into the clip (0.18 for `trap`, 0.30 for `throw_in`); if you retime one, change `STRIKE` in `src/render/figure.js`. The walk, jog, run and sprint loops start with the right foot furthest forward and cover exactly the distance `src/sim/gait.js` says, so feet slide if either changes alone.

The game paints kits, numbers, faces and skin itself (`src/render/rig/paint.js`) and ignores the texture in the file.
