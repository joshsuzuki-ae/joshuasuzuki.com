# Locomotion runtime

Animation for 22 football players, driven by the simulation's positions. World space is yards with z up, as in `qb/js/gameday/` and the render prototype.

## Use it in the render prototype

Copy this folder to `qb/gfx/explore/locomotion/` in a checkout of `cursor/gfx-render-prototype-b780`.

Recommended: keep the prototype's materials, numbers, throws, catches and falls and swap only its locomotion.

```sh
node qb/gfx/explore/locomotion/tools/hook.mjs qb/gfx/render/characters.js
```

Standalone: import `loadCharacters` and `createCharacters` from `../explore/locomotion/team.js` in `players.js`. It has the same interface, plain PBR materials and a throw and catch overlay, but no falls.

## Use it directly

```js
import { loadLibrary } from "./library.js";
import { createSquad } from "./squad.js";        // takes the prototype's (it, scale, args)
import { createAnimator, FLAG } from "./animator.js";

const lib = await loadLibrary();
const a = createAnimator(lib, { mode: "blend", scale: 0.98, seed: 3 });
a.update({ x, y, vx, vy, face, flags: FLAG.BALL }, dt);   // a.pose, a.x, a.y, a.heading
```

`pose.q` holds local xyzw rotations for the 28 bones in `rig.js`; `pose.p` is the pelvis position in rig space (+Y up, +Z forward). `applyPose` in `character.js` puts it on a mesh.

Options: `mode` is `"blend"` (default) or `"match"`. Each of `inertia`, `lock`, `stride`, `warp`, `lean`, `plant` and `shots` turns off one layer when `false`. `clear: true` also lifts any free foot that moves over the turf; it is off by default. An optional `ahead(t, out)` input supplies a known future `[x, y, face]`; by default the runtime sees only the present.

## Files

| File | Role |
|---|---|
| `animator.js` | Velocity and facing filters, trajectory prediction, arm layers |
| `library.js` | Loads a baked library and groups its clips by role, speed and direction |
| `blend.js` | Speed ladders per direction, with starts, stops, cuts and backpedal turns |
| `matcher.js` | Motion matching over the same library |
| `post.js` | Inertialization, stride and orientation warp, lean, plant, foot lock |
| `squad.js`, `team.js`, `character.js` | Host adapter and three.js bodies |
| `assets/locomotion.bin` | Baked library, 126 clips |
| `tools/params.mjs`, `gait.mjs`, `author.mjs` | Authored running cycles, starts and cuts; see `KINEMATICS.md` |
| `tools/` | Baking, clip swapping, benchmark and capture |

## Tools

`HARNESS` points at the benchmark harness (recorded snaps, baseline joints, metrics), kept outside this repo.

```sh
node tools/fetch.mjs                     # source takes into $MOCAP (/tmp/mocap)
node --no-warnings tools/bake.mjs        # rewrites assets/locomotion.bin
node tools/kinematics.mjs [lib.bin]      # cadence, timing and joint angles of the clips
HARNESS=dir node tools/bench.mjs base blend match blend,lock=0 --out result.json
HARNESS=dir node tools/fairness.mjs base blend   # slide under other contact rules; stride in play
HARNESS=dir node tools/coverage.mjs
HARNESS=dir node tools/film.mjs demo "base;blend" "cut:0,start:1"
node tools/preview.mjs demo ".==Now" "sprint,cut90@1.5#Cut" --rate 0.5
```

Any benchmark or recording accepts `"spec==Label"`. `lib=other.bin` plays another library and `rt=folder` runs another copy of the runtime, such as an older checkout.

`tools/capture/shot.mjs demo.json out.mp4` renders a recording. It needs `playwright-core` and `ffmpeg`; run a copy of it next to that package with `QB` set to the `qb` folder. `tools/showcase.sh` records the comparison clips, and `tools/showcase2.sh` compares against an earlier checkout named by `OLD`.

## Swapping in other clips

`tools/swap.mjs` writes a new library with outside clips in it. No rebake or runtime change is needed.

```sh
node tools/swap.mjs --list                                # what fills each slot now
node tools/swap.mjs path/to/clips/ --out new.bin          # a .glb or a folder of them
node tools/swap.mjs gen.glb --only sprint_3 --replace sprint=sprint_3 --speed sprint_3=9.2
HARNESS=dir node tools/bench.mjs blend blend,lib=new.bin  # compare
node tools/kinematics.mjs new.bin
node tools/preview.mjs cmp ".==Before;new.bin==After" "sprint|sprint_3"
```

To ship the result, replace `assets/locomotion.bin` with it or pass its URL to `loadLibrary`.

Clips must be glTF animations on the 28-bone rig in yards, +Y up. Extras follow the characters format (`loop`, `duration`, `speed`, `heading`, `contact`, `strides`, `root_motion`, `source`). In-place loops need `speed`; starts and cuts need their travel in the pelvis or root track. A `clips.json`, `manifest.json` or same-named `.json` beside the file can add extras per clip.

The role comes from a `move` extra or the clip name: sprint, run, jog, backpedal, and shuffle become gait cycles, `accel` joins the acceleration ladder, kickslide replaces the kick slide, and start, cut, comeback, stop and turn become one-shots. A `turn` is a backpedal turn; one that begins running forward counts as a cut. Throws, catches, tackles, blocks, dropbacks and carry clips are skipped.

- A long take is cut down for you: cycles come from its fastest steady stretch, one-shots from around the move. Optional extras: `contacts` or `planted` (`{l: [[t0, t1]], r: [...]}`, seconds), `cut_at` or `go` (about when the cut or start happens), `turn` (radians) and `from` (stance of a start). Copies marked `mirrored` are skipped, since every one-shot is mirrored on import.
- By default a new clip retires the one covering the same ground. `--add` keeps both, `--replace old=new` chooses, `--as clip=role` forces a role, `--off regex` disables clips, `--raw` skips foot pinning and `--speed clip=v` retimes a cycle.
- `--map file.json` sets any of `role`, `replace`, `speed`, `heading`, `rate`, `window` (`[t0, t1]` seconds), `mid`, `from` (stance clip for a start) and `full` (play without a gait cycle mixed under) per clip.

## Credits

- The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217. Free to copy, modify and redistribute (http://mocap.cs.cmu.edu/faqs.php); BVH conversion from https://github.com/una-dinosauria/cmu-mocap. Takes 16_51, 16_57, 35_02, 102_03, 102_13, 102_23, 102_24, 102_25, 102_26, 102_27, 102_28, 102_30, 127_03, 127_05, 127_10, 127_12, 127_15, 127_18, 127_20, 128_05, 143_02, 143_03, 143_42.
- Open Motion Project by ACCAD / The Ohio State University (https://accad.osu.edu/research/motion-lab/mocap-system-and-data), licensed CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/). Modified: retargeted, trimmed, retimed, mirrored, stretched and given new arm motion. Takes Male1_C01_StandToRun, Male1_C02_RunToStand, Male1_C05_WalkToRun, Male1_C08_RunBackToStand, Male1_C09_RunBackTurnRunForward, Male1_C10_RunBackStopRunForward, Male1_C11_RunTurnLeft90, Male1_C12_RunTurnLeft45, Male1_C13_RunTurnLeft135, Male1_C14_RunTurnRight90, Male1_C15_RunTurnRight45, Male1_C16_RunTurnRight135, Male1_C17_RunTurnAround, Male1_C18_RunTurnChangeDirection, Male2_B1_StandToWalk, Male2_B5_WalkBackwards, Male2_C5_WalkToRun, Male2_C7_RunBackwards, Male2_C9_RunBackwardsTurnRunForward, Male2_C10_RunBackwardsStopRunForward, Male2_C12_RunTurnLeft45, Male2_D3_RunToReady, Male2_D6_ReadyToRun.
- Models and `assets/animations.glb` come from the characters prototype. Body mesh, morph targets and skin weights: MakeHuman / MPFB2, CC0. Skin, eyes and eyebrows: MakeHuman system assets, CC0; the lineman's base skin is `mindfront_aksel_skin` by Mindfront (MakeHuman skins02, CC0). `animations.glb` also uses CMU 16_15.
