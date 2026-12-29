# Rigged player models and clips

Builds the glTF players and clip library in `qb/gfx/characters/assets/`. That folder also has the runtime (`players.js`, `animator.js`) and a demo page (`index.html`, served from the repo root).

```sh
scripts/qb-gfx-characters/fetch.sh /tmp/gfx-src   # sources and Node tools; needs Python with numpy scipy pillow xatlas
export GFX_SRC=/tmp/gfx-src
python scripts/qb-gfx-characters/build.py qb/gfx/characters/assets   # or name models, or `clips`
node scripts/qb-gfx-characters/check.mjs                             # validate and list clips
node scripts/qb-gfx-characters/check.mjs --skeleton > skeleton.json  # bone table
```

## Skeleton

One skeleton of 28 bones is shared by every model. Units are yards. In the glTF files +Y is up, the player faces +Z and +X is the player's left. Feet stand at y = 0 around the origin.

The rest pose is an A-pose and every rest rotation is identity, so a bone's local rotation is relative to the model's axes. Bone names, order, parents and offsets are identical in all files and in the early drop; `skeleton.json` lists them. Inverse bind matrices are pure translations.

```
root
  pelvis
    spine_01 > spine_02 > spine_03
      neck_01 > head
      clavicle_l > upperarm_l > lowerarm_l > hand_l > fingers_l
      clavicle_l > pad_l
      (same on _r, plus socket_ball under hand_r)
    thigh_l > calf_l > foot_l > ball_l   (same on _r)
```

- The unscaled body is 1.88 m (2.06 yd) tall without the helmet. Models carry a suggested uniform scale in the root node's extras.
- `fingers_*` curls the four fingers as one.
- `pad_*` carries the outer shoulder pad. Give it 45% of the rotation that takes the upper arm from its rest direction to its current direction, in clavicle space. Left at rest, the sleeve will crease.
- `socket_ball` is the centre of a held football, long axis on local +Z.

To place a model in the gameday world (z up), rotate it +90° about X and then turn it by `facing + 90°` about Z, where facing 0 points along +X.

## Models

`<build>.glb` is full detail and `<build>_lod1.glb` is a light version. Each has one skinned mesh with one primitive per material slot. The root node's extras are `build`, `scale`, `splay` (suggested extra outward angle of the arms in radians), `triangles` and `lod`. In full-detail files each primitive's extras hold `midIndices` and `farIndices`, accessor indices of lighter index lists over the same vertices (-1 means leave that slot out).

### Recoloring

Set `material.color` (glTF `baseColorFactor`) on any slot marked `extras.recolor`:

`jersey, trim, trim2, pants, pants_trim, belt, socks, socks_low, sleeves, gloves, cleats, helmet, helmet_stripe, helmet_stripe2, facemask`

`pants_trim2` is still accepted as a name but no current model uses it. Fixed slots are `hardware, tape, sole, metal, skin, eyes, brows`. Not every build has every slot.

In full-detail models all slots except `skin`, `eyes` and `brows` share one atlas: a neutral shade map multiplied by the slot colour, an occlusion/roughness/metalness map and a normal map. A loader must choose what counts as skin by slot name, never by whether a map is present. To save draw calls, merge those slots and move each colour into vertex colours, as `players.js` does. Skin keeps MakeHuman's UV layout in every build. Light models have no textures and carry shading in vertex colours.

### Adding a model

Skin to the same bones and bind pose, use these slot names where the kit should be recolored, and keep one material per slot. `loadPlayers({ models: { lineman: url } })` swaps one in. A slot named outside the list keeps its own colour, and primitives whose maps differ from the first kit material stay separate meshes. `?model=<build>:<url>` on the demo page previews it. A missing `socket_ball` is added at the shared offset.

## Clips

`animations.glb` holds the skeleton and the clips, bound by bone name. Each clip has rotation tracks and translation tracks for `pelvis` and `socket_ball` only. Keys are evenly spaced at 30 or 60 per second with linear interpolation; constant tracks have two keys. Loops repeat their first key at the end.

Extras on each animation:

| Key | Meaning |
| --- | --- |
| `loop` | whether the clip repeats |
| `duration` | seconds |
| `speed` | ground speed in yd/s at scale 1; 0 for clips on the spot |
| `heading` | travel direction from facing in radians, + to the left, π backward |
| `contact` | `{l: [start, end], r: [start, end]}` of each foot's ground contact as a fraction of the cycle; end < start wraps, `[0, 1]` is always down |
| `strides` | the contact cycle repeats this many times per loop (default 1) |
| `root_motion` | travel is left in the pelvis track; every other clip is in place |
| `release`, `catch` | seconds into `throw` and `catch` |
| `upper_body` | meant to be layered from `spine_02` up |
| `pair` | `{gap, with}`: stand the two players `gap` yards apart (times scale) facing each other and play both clips from the same time |
| `fitted` | hands are planted, so skip any limb splay |
| `source` | `authored`, or the capture it was made from |

In `block_drive` the blocker gains ground and the rusher (`rush_give`) yields; `block_give` and `rush_drive` are the reverse. All six paired loops share one length and beat.

### Adding clips

Write a glb with the same skeleton and the extras above. `loadPlayers({ clips: [url] })` merges it over the library, and `qb/gfx/characters/index.html?anims=<url>&clip=<name>` previews a clip. Clips without `pad_*` tracks get pad motion derived from the arms. Locomotion clips used in the blend tree should hold one stride with the left foot landing near the start of the cycle.

## Licenses

- Body mesh, morph targets, skin weights: MakeHuman / MPFB2 assets, CC0.
- Skin, eyes and eyebrows: MakeHuman system assets, CC0; the lineman's base skin is `mindfront_aksel_skin` by Mindfront from the MakeHuman skins02 pack, CC0. All are repainted here.
- Helmet, mask, pads, cleats and cloth textures: generated by these scripts.
- The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217. Takes 16_15, 35_17, 102_10, 143_01 and 143_03, free to copy, modify and redistribute (http://mocap.cs.cmu.edu/faqs.php), taken from the BVH conversion at https://github.com/una-dinosauria/cmu-mocap.
- Backpedal: Open Motion Project by ACCAD / The Ohio State University (https://accad.osu.edu/research/motion-lab/mocap-system-and-data), CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/), take Male2_C7_RunBackwards, retargeted, looped and given new arm motion.
- `qb/gfx/characters/vendor/` is three.js (MIT).
