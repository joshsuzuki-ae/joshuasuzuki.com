# Character animation

Animates every player on the shared 28-bone rig during live play.

- `bridge.js` retargets the figure that `motion.js` and `captured.js` produce, so falls, catches, throws, handoffs and the first-person body all carry over. Nothing looks ahead of the simulation.
- `intent.js` reads what a player is doing this frame and decides who may use locomotion.
- `locomotion/` is the blend-space runtime from the locomotion exploration. It takes over free running and standing, and `core.js` fades between it and the bridge. `route.js` reads the break a receiver is running toward so the cut fits it.
- `contact.js` describes the slot where a two-player contact system plugs in, and adapts the contact exploration's director to it.
- `grip.js` and `ball.js` close the hands on the football and seat the game's ball on the rig's socket.
- `gltf.js`, `skeleton.js`, `fit.js` and `body.js` load a character, measure its proportions and draw it, so another model on the same rig can replace these.
- `players.js` has the same entry points as `../render/players.js`.

## Use

```js
import { createPlayers, loadPlayers } from "../anim/players.js";
const players = createPlayers({ light, theme, loaded: await loadPlayers(false, { contact }) });
```

`loadPlayers` options: `models` (glb URLs per build), `data` (models already loaded, such as `adoptSculpted(...)`), `locomotion` (default true), `loco` (options for its animator), `contact`, `kit`, `buildOf` and `eyes`.

Each entry of the returned `info` adds `ballPose`, `ballSize`, `root` and `owned` to what the prototype returns.

Open `index.html` from a static server for a demo. `?cam=eyes`, `?cam=follow&on=o_X`, `?loco=0`, `?model=<url>`, `?contact=<folder url>`, `?kit=<folder url>&kitParts=<urls>` and `?players=prototype` change it.

## Tools

The tools read recorded snaps from the locomotion benchmark harness, which is not in this repo. `MODEL=<glb>` checks another character and `CONTACT=<folder>` fills the contact slot.

```sh
HARNESS=<harness dir> node --no-warnings tools/verify.mjs --n 60
HARNESS=<harness dir> node --no-warnings tools/cost.mjs --n 20
HARNESS=<harness dir> node --no-warnings tools/refit.mjs --n 6
HARNESS=<harness dir> node --no-warnings tools/cuts.mjs --n 60
```

With `--scale 1.14 --ball 1.7` (or `--scale 1.75`), `verify.mjs` uses the enlarged figures of QB1.

## Credits

The locomotion runtime and `locomotion/assets/locomotion.bin` come from the locomotion exploration (branch `cursor/gfx-explore-locomotion-651d`, commit `7174a5af`), including its authored runs, starts and cuts; its bake tools and the source list are there. Here the runtime has only its blend-space mode, restarts from a seed, can enter a stride at a matching phase and takes a `route` input for choosing cuts (`route: false` ignores it). A foot left more than 0.6 yd from the new clip on a switch now steps across that gap instead of jumping into range.

- The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217. Free to copy, modify and redistribute (http://mocap.cs.cmu.edu/faqs.php); BVH conversion from https://github.com/una-dinosauria/cmu-mocap. Takes 16_51, 16_57, 35_02, 102_03, 102_13, 102_23, 102_24, 102_25, 102_26, 102_27, 102_28, 102_30, 127_03, 127_05, 127_10, 127_12, 127_15, 127_18, 127_20, 128_05, 143_02, 143_03, 143_42.
- Open Motion Project by ACCAD / The Ohio State University (https://accad.osu.edu/research/motion-lab/mocap-system-and-data), licensed CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/). Modified: retargeted, trimmed, retimed, mirrored, stretched and given new arm motion. Takes Male1_C01_StandToRun, Male1_C02_RunToStand, Male1_C05_WalkToRun, Male1_C08_RunBackToStand, Male1_C09_RunBackTurnRunForward, Male1_C10_RunBackStopRunForward, Male1_C11_RunTurnLeft90, Male1_C12_RunTurnLeft45, Male1_C13_RunTurnLeft135, Male1_C14_RunTurnRight90, Male1_C15_RunTurnRight45, Male1_C16_RunTurnRight135, Male1_C17_RunTurnAround, Male1_C18_RunTurnChangeDirection, Male2_B1_StandToWalk, Male2_B5_WalkBackwards, Male2_C5_WalkToRun, Male2_C7_RunBackwards, Male2_C9_RunBackwardsTurnRunForward, Male2_C10_RunBackwardsStopRunForward, Male2_C12_RunTurnLeft45, Male2_D3_RunToReady, Male2_D6_ReadyToRun.
- Low-detail models in `assets/` come from the characters prototype. Body mesh, morph targets and skin weights: MakeHuman / MPFB2, CC0.
