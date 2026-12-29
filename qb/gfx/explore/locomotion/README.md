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

Options: `mode` is `"blend"` (default) or `"match"`. Each of `inertia`, `lock`, `stride`, `warp`, `lean`, `plant`, `shots` and `clear` turns off one layer when `false`. `alt` swaps in the other sprint. An optional `ahead(t, out)` input supplies a known future `[x, y, face]`; by default the runtime sees only the present.

## Files

| File | Role |
|---|---|
| `animator.js` | Velocity and facing filters, trajectory prediction, arm layers |
| `blend.js` | Speed ladders per direction, with starts, stops, cuts and backpedal turns |
| `matcher.js` | Motion matching over the same library |
| `post.js` | Inertialization, stride and orientation warp, lean, plant, foot lock |
| `squad.js`, `team.js`, `character.js` | Host adapter and three.js bodies |
| `assets/locomotion.bin` | Baked library, 106 clips |
| `tools/` | Baking, benchmark and capture |

## Tools

`HARNESS` points at the benchmark harness (recorded snaps, baseline joints, metrics), kept outside this repo.

```sh
node tools/fetch.mjs                     # source takes into $MOCAP (/tmp/mocap)
node --no-warnings tools/bake.mjs        # rewrites assets/locomotion.bin
HARNESS=dir node tools/bench.mjs base blend match blend,lock=0 --out result.json
HARNESS=dir node tools/coverage.mjs
HARNESS=dir node tools/film.mjs demo "base;blend" "cut:0,start:1"
```

`tools/capture/shot.mjs demo.json out.mp4` renders a recording. It needs `playwright-core` and `ffmpeg`; run a copy of it next to that package with `QB` set to the `qb` folder. `tools/showcase.sh` records all the comparison clips.

## Credits

- The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217. Free to copy, modify and redistribute (http://mocap.cs.cmu.edu/faqs.php); BVH conversion from https://github.com/una-dinosauria/cmu-mocap. Takes 16_51, 16_57, 35_02, 35_17, 35_18, 35_20, 102_03, 102_10, 102_13, 102_23, 102_24, 102_25, 102_26, 102_27, 102_28, 102_30, 127_03, 127_05, 127_08, 127_10, 127_12, 127_15, 127_18, 127_20, 128_05, 143_01, 143_02, 143_03, 143_42.
- Open Motion Project by ACCAD / The Ohio State University (https://accad.osu.edu/research/motion-lab/mocap-system-and-data), licensed CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/). Modified: retargeted, trimmed, retimed, mirrored, stretched and given new arm motion. Takes Male1_C01_StandToRun, Male1_C02_RunToStand, Male1_C03_Run, Male1_C05_WalkToRun, Male1_C08_RunBackToStand, Male1_C09_RunBackTurnRunForward, Male1_C10_RunBackStopRunForward, Male1_C11_RunTurnLeft90, Male1_C12_RunTurnLeft45, Male1_C13_RunTurnLeft135, Male1_C14_RunTurnRight90, Male1_C15_RunTurnRight45, Male1_C16_RunTurnRight135, Male1_C17_RunTurnAround, Male1_C18_RunTurnChangeDirection, Male2_B1_StandToWalk, Male2_B5_WalkBackwards, Male2_C5_WalkToRun, Male2_C7_RunBackwards, Male2_C9_RunBackwardsTurnRunForward, Male2_C10_RunBackwardsStopRunForward, Male2_C12_RunTurnLeft45, Male2_D3_RunToReady, Male2_D6_ReadyToRun.
- Models and `assets/animations.glb` come from the characters prototype. Body mesh, morph targets and skin weights: MakeHuman / MPFB2, CC0. Skin, eyes and eyebrows: MakeHuman system assets, CC0; the lineman's base skin is `mindfront_aksel_skin` by Mindfront (MakeHuman skins02, CC0). `animations.glb` also uses CMU 16_15.
