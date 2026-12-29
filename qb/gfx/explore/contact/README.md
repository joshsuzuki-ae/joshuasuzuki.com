# Two-player contact

Blocks, tackles and sacks for the glTF players of the renderer prototype (`../../render`). The simulation decides who is in contact, where, and how it ends; this code only poses the bodies.

## Run

```sh
node qb/gfx/explore/contact/tools/serve.mjs 8741
# http://localhost:8741/qb/gfx/explore/contact/demo.html
```

Query options: `scene`, `approach=keyed,ragdoll,ik`, `stage=stadium`, `line=5` (a row of blocks), `caps`, `recorded` (allows recorded scenario names), `angle`, `elev`, `dist`, `move=swim` (repeat one block exchange: `drive`, `push`, `tug`, `stone`, `bull`, `swim`, `rip`, `break`), `clip=chase-trip` (force one takedown).

Tools, all under `qb/gfx/explore/contact/tools/`:

```sh
node tools/eval.mjs keyed all --bench --json out.json   # metrics; --json also checks repeatability; --rec file
node --no-warnings tools/live.mjs keyed                  # drives live snaps, checks the sim is unchanged
node --no-warnings tools/director.mjs                    # replay, pause, seeking, anticipation, line limits
node --no-warnings tools/lines.mjs 12                    # falls near goal and first-down lines in simulated snaps
node --no-warnings tools/shipped.mjs keyed --json out.json   # against the shipped Gameday animation
```

`shipped.mjs` also takes `--rec`, `--only falls|blocks`, `--other <checkout>` and X records stills, sheets and clips from the demo and `film.mjs` records frames of simulated snaps in the renderer. Both need `playwright-core` (`PW=<folder with it>`).

## Use

In the contact slot of the animation layer (`qb/gfx/anim`):

```js
import { createSlot } from "../explore/contact/slot.js";
const slot = await createSlot();
createCore({ ..., contact: slot });
```

`slot.update(view)` returns `Map id -> { local, w, mask, keepBall, kind, role, partner, clip, mix, body }`. `w` is the weight to draw the pose with; `mix` says how much of the moment belongs to contact.

Without that layer:

```js
import { APPROACHES, DEFAULT, init } from "./approaches/index.js";
import { createDirector } from "./director.js";
import { apply, readPose } from "./bind.js";

await init();                                  // unpacks the baked clips
const dir = createDirector(APPROACHES[DEFAULT], { clock: true });
// Each frame, after the renderer poses its men. deadFor: seconds since the whistle.
for (const [id, pose] of dir.update(dt, state, (id) => readPose(men.get(id)), { deadFor })) apply(men.get(id), pose);
```

- `dir.slots` and `dir.bodies` describe each man and where he is drawn: `{ x, y, yaw, head, chest, pelvis, hands, feet, ball, radius, down, ... }`. `lyingPoints(bodies)` in `replay.js` gives the list of bodies on the ground that the game walks other men around after the whistle.
- `dir.slotsAt(t, poseOf)` shows any recorded moment. `createSession` follows a game from play to play and serves replay frames from what each play recorded.
- `renderer-hook.js` does this inside `qb/gfx/render/characters.js` with two added lines.
- `createContact` in `index.js` runs a single pair. Options: `bounds: { lo, hi }` keeps the ball between two lines, `clip` forces a takedown, `enterWas` gives the entry poses one step earlier.

Kinds: `block`, `tackle`, `sack`, `release`, and the edits laid over a man's own pose: `anticipate`, `help`, `chip`, `second`, `clear`.

## Parts

| File | What |
|---|---|
| `fight/` | Blocks: procedurally stepping bodies and IK arms driven by authored exchanges |
| `approaches/keyed.js`, `approaches/keyed/` | 12 hand-authored paired takedowns, baked offline, chosen by angle, varied within a family and fitted to the lines |
| `inertia.js` | Handovers that carry each joint's offset and speed |
| `overlay.js` | Anticipation and other edits over an existing pose |
| `director.js`, `replay.js`, `slot.js` | Running a play, recording it, and filling the animation layer's slot |

Tackles are also baked for a lineman tackling a receiver. Other build pairs are refit from the nearest baked pair, the common ones during `init`. After editing keys, rebake with `node qb/gfx/explore/contact/approaches/keyed/build.mjs`.

Earlier alternatives remain for comparison: `ragdoll` (XPBD bodies with muscles) in `approaches/ragdoll*`, `ik` (shared momentum and full-body IK) in `approaches/ik*`, and `baseline` (separate clips). They take `clips: loadClips(anims.clips)` from `loco.js`.

## Metrics (`metrics.js`)

- Overlap uses 17 capsules per body. Hands are ignored. Trunk overlap over 5 cm and limb overlap over 6 cm count as deep; `held*` skips the first 0.25 s and the exit.
- A pop is one of 11 joints per man changing its per-frame movement by more than 4.6 cm at 60 Hz, summed over both men.
- Touch is the share of hands within about 7 cm of the other man.
- Drift is the distance from the pelvis to the simulated spot.
