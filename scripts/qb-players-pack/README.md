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
- Root extras: `fit`, `number: {front: [y, size], back: [y, size]}`.
- Optional attributes: `_NUM` (u, v, weight in the number square) and `_SWAY` (0 fixed .. 1 free).
- Morphs the runtime drives: `bulk`, `belly`, `thigh`, `hip_*`, `knee_*`, `arm_*`. At most five morphs reach one vertex.
- Hands built on the reference mannequins get fifteen finger bones each (`fingers.py`, `rig/fingers.npz`); `qb/gfx/players/hands.js` poses them and closes them on the ball.
- Parts the runtime knows: `mask_open|medium|heavy`, `visor`, `mouthguard`, `hand_*`, `fphand_*`, `glove_*`, `cleats`, `spat`, `tape_*`, `elbow_*`, `brace_*`, `towel_front|rear|left|right`, `wristband`, `backplate`, `warmer`, `hair_*`.

## What comes out

`"QBPK"`, the header's length, a JSON header, then the blobs it lists: three WebP atlases and gzipped geometry. Every piece shares one vertex buffer and one pair of atlases. A piece has index ranges for full, middle and far detail, for the view from inside the head, and for casting shadows. Each vertex names a material, whose colors `qb/gfx/players/dress.js` sets per player.

`--most` caps the height of the atlas. Tiles shrink together until they fit.

## Pieces

`pieces/<name>.py` changes what is built without editing `build.py` or `pack.py`. `hooks.py` lists the order. Every hook is optional; a hook that returns `None` leaves its input alone. `SKIP=a,b` leaves pieces out and `PIECES=a,b` runs only those. Keep data files in `pieces/<name>_data/` and find them with `data('<name>', 'file')`.

- `DRIVERS = ['elbow_l']` adds morph drivers. `MAXM = 8` raises the morphs per vertex.
- `ATTRS = {'aMine': (4, 'u1')}` adds a vertex attribute, filled per primitive in `q['x']['aMine']`. Types: `u1`, `u2` (0..1), `i1`, `i2` (-1..1), `byte` (0..255 as is), `f4`.
- `args(A)` edits the parsed options (`A.hair`, `A.drop`, `A.face`, `A.body`, `A.helmet`, `A.most`, `A.bscale`, ...).
- `path(full, rel)` returns another file for a source such as `helmet/helmet_lean.glb` or `bodies/body_lineman.glb`.
- `faces(list)` edits the face list. Maps may be paths or float arrays.
- `shapes(F, P, D, k)` edits the procedural build deltas `{name: (n, 3)}`.
- `source(src, prefix, kw, pk)` runs first for each source. Prefixes are `helmet-<fit>`, `ends-<fit>`, `head-<fit>[-old]` and the body names. Edit `src.prims` (dicts with `P N UV D I mid far part mat attrs morphs`, and `seat`, `fing` on arms and hands), `src.mats`, `src.cache` (images) and `kw` (`size`, `skin`, `eye`, `bump`, `opts`, `number`, ...). `pack.material()`, `pack.prim()`, `pack.weights_from()` and `pack.morphs_from()` make new geometry; new geometry on the old bodies gets no build morphs unless given. `pack.bake()` rasterizes per-vertex values, such as positions, into UV space. Material extras `tile='name'` and `tileSize=512` give it an atlas tile of its own; `truecolor=True` keeps its colors.
- `gear(A, B, c)` edits a kit tile. `A` = normal xy, sqrt(shade); `B` = occlusion, roughness, trim 1, trim 2. `c.mask(lambda p, f: ...)` covers chosen primitives; `c.chan[i]` names the trims; `c.size` and `c.crop` may change. Return `(A, B)`.
- `skin(A, B, c)` edits a skin or true-color tile. `A` = sRGB color; `B` = normal xy, roughness, hair. `c.kind`, `c.face` (the face entry or None), `c.covered`, `c.size`.
- `number_uv(q, p, number, src, prefix)` may replace the number mapping.
- `mat(m, c)` edits the material record before it is stored. Extra keys reach `paint()` at run time.
- `prim(q, c)` edits the finished primitive: `P N UV D L[3] aux sway morphs mat tile cast inside face`, plus `x`, `only_inside` and `sways` (moves with the air like a towel). `aux` holds -4..4; its fourth column moves hands off the ball. `c` has `src prefix p info part slot mat pack prims opts`. `pack.split()` duplicates vertices between two classes.
- `added(out, src, prefix, pk)` edits `{part: [q]}` of a finished source.
- `extra(pk, meta, A)` runs once every source is in. Add sources with `pk.add()` and list them in `meta['bodies'][b]['sets']`, put values in `meta`, and add textures with `pk.add_map(name, array, raw=False, repeat=False, srgb=False)`.
- `tiles(pk)` edits `pk.tiles` (`size`, `A`, `B`, `of`) before layout.
- `levels(L, q, name, pk)` edits the five index lists: full, mid, far, inside, cast.
- `head(head, pk)` edits the final header.
