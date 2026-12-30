# Character animation

Animates every player on the shared 28-bone rig during live play.

- `bridge.js` retargets the figure that `motion.js` and `captured.js` produce, so falls, catches, handoffs and the first-person body all carry over. Nothing looks ahead of the simulation.
- `intent.js` reads what a player is doing this frame and decides who may use locomotion.
- `locomotion/` is the blend-space runtime from the locomotion exploration. It takes over free running and standing, and `core.js` fades between it and the bridge. `route.js` reads the break a receiver is running toward so the cut fits it, and holds it back on routes that depend on the coverage.
- `qb.js` poses the quarterback from the stance through the dropback, play-action fake and set to throwing and watching the pass. It reads the simulation and replaces the pose underneath, with feet planted in the world, knees kept apart and turn rates capped. A replay of a snap shown live turns his body as it did then. The set is laid out from the library's `qb_set` idle. Handoffs, flips, scrambles, falls, reactions and the first-person body are left to the other sources.
- `qb-throw.js` holds the throw styles (quick, drive, touch, deep, rushed, on the run), traced from `throw-clip.js` and picked from what was thrown.
- `throw.js` plays a single baked throw clip, timed to the release. It is used when `passer` is a clip, such as the default export of `throw-clip.js`, or with locomotion off.
- `soften.js` limits how abruptly hands and feet change speed while fading between locomotion and the bridge.
- `avoid.js` steers a teammate who would run through the quarterback around him, starting before they meet. `fakePlan()` settles when and on which side the back comes by for a play-action fake, for both this and `qb.js`; where he will not arrive in reach during the drop there is no fake. That back passes closer, and handoffs, real meshes and shovel passes keep their paths. `driver.js` calls it in place of any routing around the quarterback that `scene.js` does. Room the game's own spacing has already made counts toward it. It is off in first person and with `clear: false`.
- `twist.js` caps how far the chest turns from the hips on a catch. `reach.js` gets a defender's hands up for a pass coming down near him and brings an interception down into the carry.
- `lanes.js` does the same in first person, live and in replays, for backs on under-center play fakes. A back the simulation runs through the quarterback during the drop goes round the camera, a blocker toward the man he picks up, comes back onto his line once past, and is back on it by the time a pass reaches him. Locomotion keeps running his own path meanwhile, so the detour never plays as a cut. It moves the same backs, and no further, than `clearNearLens` in `qb/fp/js/view.js`, which `qb/fp/js/main.js` now leaves to the standard renderer. Handoffs and plain dropbacks keep their paths.
- `guard.js` runs the eye guard again on the drawn bodies, at the spot the first-person picture is drawn from, including while the quarterback's own body is hidden. While he scrambles freely, `free-clear.js` first eases nearby blockers and the men they block about a yard off that spot. `ease.js` times the catch ease on replay tapes.
- `turn/track.js` follows the quarterback's head turn through a play-action fake (`frame.headTurn`). While it is drawn, `under/turned.js` and `layers/eyes/turned.js` carry the hands round with the head and hold the ball out on the side the turn names (less far when the back will not arrive in time, and back in once a boot spin has passed him), `../football/snap-turn.js` bends a snap toward turned hands and keeps it and an early throw clear of the lens, and `../camera/turn-room.js` takes under-center backs a little further round it. Without a turn none of them does anything.
- `clear.js` steps bystanders off players lying on the turf after the whistle.
- `pairs/` is the two-player contact from the contact exploration: blocks, tackles and sacks. `bundled.js` loads it. If it fails to load or throws, the players go on without it. It never touches the body seen in first person or the man in contact with that body.
- `contact.js` describes the slot where a two-player contact system plugs in, and adapts the contact exploration's director to it.
- `grip.js` and `ball.js` close the hands on the football and seat the game's ball on the rig's socket.
- `gltf.js`, `skeleton.js`, `fit.js` and `body.js` load a character, measure its proportions and draw it, so another model on the same rig can replace these.
- `layers/` holds further motion layers that plug into the hooks `core.js` calls; `layers/index.js` describes them.
- `players.js` has the same entry points as `../render/players.js`. It no longer loads the standard renderer's `player.bin`, so `model` is null.

## Use

```js
import { createPlayers, loadPlayers } from "../anim/players.js";
const players = createPlayers({ light, theme, loaded: await loadPlayers(false) });
```

`loadPlayers` options: `models` (glb URLs per build), `data` (models already loaded, such as `adoptSculpted(...)`), `locomotion` (default true), `loco` (options for its animator), `contact` (`false` for none, or another system for the slot), `kit`, `buildOf`, `eyes`, and `passer`, `soft` and `clear` (each `false` to turn that part off; `passer: false` keeps the game's own quarterback motion). `eyes.size` and `eyes.ball` scale the first-person body and its ball. `layers: false` turns the motion layers off.

Each entry of the returned `info` adds `ballPose`, `ballSize`, `root`, `owned` and `contact` to what the prototype returns. `owned` is 0..1 and `contact` is `{ kind, role, partner, clip, body }` or null.

Replays show the contact that the same `players` recorded in live play. Past the end of a tape, pass `replay: true`, `fallers` (`whoFalls(state)` from `motion.js`) and `deadFor`. Alternatively keep drawing that time as live play and add `contactReplay: true`; a shallow copy of the live state drawn that way straight after a replay, as the replay camera director does, is recognised without it.

## Credits

The locomotion runtime and `locomotion/assets/locomotion.bin` come from the locomotion exploration (branch `cursor/gfx-explore-locomotion-651d`, commit `4bd103f5`), including its authored runs, starts and cuts and the break hints in `route.js`; its bake tools and the source list are there. Here the runtime has only its blend-space mode.

- The throw in `throw-clip.js` (`gen_throw`, also the basis of `qb-throw.js`) and `gen_start_wr` were generated with [Kimodo-SOMA-RP-v1.2](https://huggingface.co/nvidia/Kimodo-SOMA-RP-v1.2) under the [NVIDIA Open Model License](https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/), and `gen_comeback` and `gen_start_ready` with [ARDY-SOMA-RP-30FPS-Horizon60](https://huggingface.co/nvidia/ARDY-SOMA-RP-30FPS-Horizon60), whose model card names the [NVIDIA Open Model Agreement](https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-agreement/). Both terms say NVIDIA does not claim ownership of outputs. The clips come from the motion generation prototype (`cursor/motion-gen-4f04` at `e942b067`) and were trimmed and refitted.
- The data used in this project was obtained from mocap.cs.cmu.edu. The database was created with funding from NSF EIA-0196217. Free to copy, modify and redistribute (http://mocap.cs.cmu.edu/faqs.php); BVH conversion from https://github.com/una-dinosauria/cmu-mocap. Takes 16_51, 16_57, 35_02, 102_03, 102_13, 102_23, 102_24, 102_25, 102_26, 102_27, 102_28, 102_30, 127_03, 127_05, 127_10, 127_12, 127_15, 127_18, 127_20, 128_05, 143_02, 143_03, 143_42.
- Open Motion Project by ACCAD / The Ohio State University (https://accad.osu.edu/research/motion-lab/mocap-system-and-data), licensed CC BY 3.0 (https://creativecommons.org/licenses/by/3.0/). Modified: retargeted, trimmed, retimed, mirrored, stretched and given new arm motion. Takes Male1_C01_StandToRun, Male1_C02_RunToStand, Male1_C05_WalkToRun, Male1_C08_RunBackToStand, Male1_C09_RunBackTurnRunForward, Male1_C10_RunBackStopRunForward, Male1_C11_RunTurnLeft90, Male1_C12_RunTurnLeft45, Male1_C13_RunTurnLeft135, Male1_C14_RunTurnRight90, Male1_C15_RunTurnRight45, Male1_C16_RunTurnRight135, Male1_C17_RunTurnAround, Male1_C18_RunTurnChangeDirection, Male2_B1_StandToWalk, Male2_B5_WalkBackwards, Male2_C5_WalkToRun, Male2_C7_RunBackwards, Male2_C9_RunBackwardsTurnRunForward, Male2_C10_RunBackwardsStopRunForward, Male2_C12_RunTurnLeft45, Male2_D3_RunToReady, Male2_D6_ReadyToRun.
- Low-detail models in `assets/` come from the characters prototype. Body mesh, morph targets and skin weights: MakeHuman / MPFB2, CC0.

`pairs/` comes from the contact exploration (branch `cursor/gfx-explore-contact-7bac`, commit `0e8b87bb`), reduced to its keyed approach. Three changes: pass-rush blocks more than 1.4 yards apart after the catch are ignored, a replay of a play left before its whistle was shown has no contact after the whistle, and in First Person (`onTime`, turned on by `frame.steadyEye` and `paceFall()`) a tackle or sack recorded for a replay, or on a live frame more than 0.1 s behind the whistle, is never recorded before that whistle. Ordinary live frames stamp it as before.
