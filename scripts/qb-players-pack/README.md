# Player packer

Builds `qb/gfx/players/assets/players.bin`, the one file the new renderer loads its players from. `qb/gfx/players/pack.js` reads it.

```sh
pip install numpy scipy pillow opencv-python-headless
mkdir -p /tmp/gfx-src && (cd /tmp/gfx-src && npm i meshoptimizer@1.3)
GFX_SRC=/tmp/gfx-src python3 scripts/qb-players-pack/build.py <parts> qb/gfx/players/assets/players.bin
```

The source parts are not kept in the repository. `build.py --help` lists the options for atlas sizes, image quality and parts to leave out.

## Source parts

```
<parts>/
  faces/head_lean.glb, head_heavy.glb
  faces/faces/faces.json        [{name, morph, albedo, normal?, orm?, hairmask?, tones: [lo, hi], fits}]
  helmet/helmet_lean.glb, helmet_heavy.glb
  hands/hands_lean.glb, hands_heavy.glb      optional; --hands none keeps the old hands and cleats
  <bodies>/body_{receiver,backer,lineman}.glb optional, with --bodies <bodies>
```

Any build without a new body comes from `qb/gfx/render/assets/characters/`, with forearms cut from the reference mannequins in `rig/` so that they meet the new hands. `rigs.json` holds the measurements the animation layer takes from those characters.

Each GLB is skinned to the 28 bones of `rig/skeleton.json`, in yards, +Y up, facing +Z, +X to the player's left.

- Primitive extras: `part` names an optional piece (`body` is always worn); `midIndices` and `farIndices` are coarser index lists over the same vertices; `targetNames` names the morph targets. Missing coarse lists are generated.
- Material extras: `slot`, `cloth` (0..1), `mask` (texture index) with `trims: {r, g, b}` naming the slots its channels blend in, `skinMean`, `recolor`. A material named `slot@variant` is a second material of that slot. Two mask channels per material are kept.
- Root extras: `fit`, `number: {front: [y, size], back: [y, size]}`, and on hands `holds: {<morph>: {hand_move}}`.
- Optional attributes: `_NUM` (u, v, weight in the number square) and `_SWAY` (0 fixed .. 1 free).
- Morphs the runtime drives: `bulk`, `belly`, `thigh`, `hip_*`, `knee_*`, `arm_*`, and on hands `open_*`, `fist_*`, `grip_*`, `eyes_*`, `tuck_*`. A `gripfit_*` morph with a `hand_move` replaces `grip_*` and shifts the hand off the ball. At most five morphs reach one vertex.
- Parts the runtime knows: `mask_open|medium|heavy`, `visor`, `mouthguard`, `hand_*`, `fphand_*`, `glove_*`, `cleats`, `spat`, `tape_*`, `elbow_*`, `brace_*`, `towel_front|rear|left|right`, `wristband`, `backplate`, `warmer`, `hair_*`.

## What comes out

`"QBPK"`, the header's length, a JSON header, then the blobs it lists: three WebP atlases and gzipped geometry. Every piece shares one vertex buffer and one pair of atlases. A piece has index ranges for full, middle and far detail, for the view from inside the head, and for casting shadows. Each vertex names a material, whose colors `qb/gfx/players/dress.js` sets per player.

`--most` caps the height of the atlas. Tiles shrink together until they fit.
