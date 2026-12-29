# Generated motion clips

`motion-gen.glb` holds 38 animation clips for the 28-bone skeleton of the characters prototype (`qb/gfx/characters/`, branch `cursor/gfx-characters-af9e`). They were generated with NVIDIA Kimodo and ARDY, retargeted, trimmed and foot-planted. The file uses the same layout as that prototype's `animations.glb`: yards, +Y up, the player facing +Z. One-shots are keyed at 30 fps and cycles at 60 fps.

Every name starts with `gen_`, so loading the file beside the stock library replaces nothing.

## Use

In the renderer prototype (`cursor/gfx-render-prototype-b780`), from this folder:

```sh
node hook.mjs ../../render/characters.js        # sprint, sprint with ball, throw
node hook.mjs ../../render/characters.js --all  # also run, carry, backpedal, kick slide
```

Run one of the two. `hook.mjs` edits that one file so `loadCharacters` calls `withGenerated` from `clips.js`. Pass your own map to fill other slots: `withGenerated(clips, readGlb, { run: "gen_run" })`.

Cuts, starts, falls and get-ups carry their own travel, and the prototype has no slot for them. Its `characters.js` would shrink their travel to 30% and start them at a random time. They are meant for a locomotion runtime.

`tools/swap.mjs` in the locomotion runtime (`qb/gfx/explore/locomotion/`, branch `cursor/gfx-explore-locomotion-651d`, commit `7174a5af`) reads this file directly:

```sh
node tools/swap.mjs ../motion-gen --out new.bin                                         # 15 clips
node tools/swap.mjs ../motion-gen --only 'gen_start_(receiver|ready|lineman)$' --out new.bin   # starts only
```

The `contact` windows stored on the running cycles cover only the part of each step that was locked. `swap.mjs` reads longer windows off the feet when a `--map` file sets `"contact": null` for those clips.

In the characters loader: `loadPlayers({ clips: [CLIPS_URL.href] })`.

## Preview

`index.html` plays each clip, beside its stock counterpart where one exists. It needs the characters prototype in the same checkout:

```sh
git fetch origin cursor/gfx-characters-af9e
git checkout FETCH_HEAD -- qb/gfx/characters
python3 -m http.server 8000   # then open /qb/gfx/explore/motion-gen/
```

## Clip metadata

Stored in each animation's `extras`. Speeds are yd/s, times are seconds, angles are radians (positive turns left).

| Field | Meaning |
| --- | --- |
| `loop`, `duration`, `speed`, `heading`, `contact`, `root_motion`, `release`, `fitted`, `source` | As in the stock library |
| `guide` | What constrained the generator beyond the text prompt |
| `ball` | The player holds a ball (until `release`) |
| `planted` | One-shots: intervals in which each foot is planted |
| `turn`, `cut_at`, `entry_speed`, `exit_speed`, `min_speed` | Cuts. The clip enters along +Z |
| `mirrored` | The left-hand clip this one mirrors |
| `go`, `from`, `exit_speed`, `speed_1s` | Starts: when the player moves, the stock stance he opens in, speed at the end and one second after `go` |
| `down`, `up`, `end_facing` | Falls and get-ups |

## Clips

| Clip | Seconds | Speed (yd/s) | Model | Guided by |
| --- | --- | --- | --- | --- |
| `gen_sprint` | 0.60 | 8.1 (loop) | Kimodo | an earlier generated run |
| `gen_run_fast` | 0.60 | 7.3 (loop) | ARDY | Text only |
| `gen_run_long` | 0.67 | 7.7 (loop) | Kimodo | an earlier generated run |
| `gen_run` | 0.60 | 6.6 (loop) | ARDY | Text only |
| `gen_cut90_left` | 1.70 | 6.5 in, 6.4 out | ARDY | an earlier generated run and a speed profile |
| `gen_cut90_low_left` | 1.70 | 6.6 in, 6.1 out | ARDY | an earlier generated run and a speed profile |
| `gen_cut45_left` | 1.70 | 7.0 in, 7.0 out | ARDY | an earlier generated run and a speed profile |
| `gen_comeback_left` | 1.80 | 6.1 in, 5.6 out | ARDY | an earlier generated run and a speed profile |
| `gen_turnaround_left` | 1.80 | 5.8 in, 5.8 out | ARDY | an earlier generated run and two waypoints |
| `gen_start_receiver` | 1.57 | 0 to 8.0 | Kimodo | one authored stance pose and an earlier generated run |
| `gen_start_receiver_b` | 1.53 | 0 to 6.7 | ARDY | one authored stance pose and a speed profile |
| `gen_start_ready` | 1.53 | 0 to 6.3 | ARDY | one authored stance pose and a speed profile |
| `gen_start_lineman` | 1.53 | 0 to 6.0 | ARDY | one authored stance pose and a speed profile |
| `gen_start` | 1.57 | 0 to 7.3 | Kimodo | Text only |
| `gen_backpedal` | 0.60 | 3.7 (loop) | ARDY | Text only |
| `gen_run_carry` | 0.57 | 6.0 (loop) | Kimodo | an earlier generated run with a tucked arm |
| `gen_throw` | 1.47 |  | Kimodo | the authored stock throw (four poses) |
| `gen_throw_b` | 1.50 |  | Kimodo | the authored stock throw (right hand only) |
| `gen_dropback` | 1.93 |  | Kimodo | authored poses |
| `gen_dropback_throw` | 3.23 |  | Kimodo | two poses of the authored stock throw and one authored pose |
| `gen_kick_slide` | 0.57 | 1.6 (loop) | Kimodo | four poses of the authored stock kick slide |
| `gen_pass_set` | 2.33 |  | Kimodo | authored poses |
| `gen_punch` | 1.40 |  | Kimodo | authored poses |
| `gen_drive` | 0.63 | 1.4 (loop) | Kimodo | authored poses |
| `gen_tackled` | 1.80 |  | Kimodo | an earlier generated run |
| `gen_tackled_front` | 1.70 |  | Kimodo | Text only |
| `gen_tackled_back` | 1.80 |  | Kimodo | Text only |
| `gen_getup_front` | 2.00 |  | Kimodo | Text only |
| `gen_getup_back` | 2.13 |  | Kimodo | Text only |
| `gen_tackled_getup` | 3.70 |  | Kimodo + ARDY | an earlier generated run |
| `gen_tackled_back_getup` | 4.50 |  | Kimodo + ARDY | Text only |
| `gen_sprint_carry` | 0.60 | 8.1 (loop) | Kimodo | an earlier generated run |
| `gen_backpedal_hold` | 0.60 | 3.7 (loop) | ARDY | Text only |

Each cut also has a mirrored `_right` version.

## Provenance

- Kimodo clips come from [Kimodo-SOMA-RP-v1.2](https://huggingface.co/nvidia/Kimodo-SOMA-RP-v1.2) under the [NVIDIA Open Model License](https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/).
- ARDY clips come from [ARDY-SOMA-RP-30FPS-Horizon60](https://huggingface.co/nvidia/ARDY-SOMA-RP-30FPS-Horizon60), whose model card names the [NVIDIA Open Model Agreement](https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-agreement/).
- Both terms say NVIDIA does not claim ownership of outputs.
- Text prompts were encoded with [kimodo-qwen3-0.6b-adapter](https://huggingface.co/ubaada/kimodo-qwen3-0.6b-adapter) (Apache-2.0).
- Guides are hand-authored poses or other takes from the same generators. No motion capture from CMU or ACCAD went into these clips. Ball grips and hand shapes are applied by the authored posing code of the characters build scripts.
