# Two-player contact

Blocks, tackles and sacks for the glTF players of the renderer prototype (`../../render`). The simulation decides who is in contact, where, and how it ends; this code only poses the two bodies.

## Run

```sh
node qb/gfx/explore/contact/tools/serve.mjs 8741
# http://localhost:8741/qb/gfx/explore/contact/demo.html
```

Query options: `scene`, `approach=keyed,ragdoll,ik`, `stage=stadium`, `line=5` (a row of blocks), `caps`, `recorded` (allows recorded scenario names), `angle`, `elev`, `dist`.

```sh
node qb/gfx/explore/contact/tools/eval.mjs all all --bench --json out.json   # metrics; --json also checks repeatability
node qb/gfx/explore/contact/tools/live.mjs keyed                             # drives a live snap, checks the sim is unchanged
```

`tools/capture.mjs` records stills, sheets and clips and needs `playwright-core` (`PW=<folder with it>`).

## Use

```js
import { APPROACHES, DEFAULT, init } from "./approaches/index.js";
import { createDirector } from "./director.js";
import { apply, readPose } from "./bind.js";
import { loadClips } from "./loco.js";

await init();                                  // unpacks the baked clips
const dir = createDirector(APPROACHES[DEFAULT], { clips: loadClips(anims.clips) });
// Each frame, after the renderer poses its men:
for (const [id, pose] of dir.update(dt, state, (id) => readPose(men.get(id)))) apply(men.get(id), pose);
```

`renderer-hook.js` does this inside `qb/gfx/render/characters.js` with two added lines and keeps the ball in the carrier's hand. `createContact` in `index.js` runs a single pair.

## Approaches

| Name | How | Files |
|---|---|---|
| `keyed` (default) | 13 hand-authored paired clips, baked offline, chosen by angle and warped to the pair | `approaches/keyed.js`, `approaches/keyed/` |
| `ragdoll` | Point-mass XPBD bodies with muscles, steered along a planned path | `approaches/ragdoll.js`, `approaches/ragdoll/` |
| `ik` | Shared momentum, full-body IK and capsule separation | `approaches/ik.js`, `approaches/ik/` |
| `baseline` | Each man plays his own clip, for reference | `approaches/baseline.js` |

Tackles are also baked for a lineman tackling a receiver. Other build pairs are refit from the nearest baked pair the first time they occur. After editing keys, rebake with `node qb/gfx/explore/contact/approaches/keyed/build.mjs`.

## Metrics (`metrics.js`)

- Overlap uses 17 capsules per body. Hands are ignored. Trunk overlap over 5 cm and limb overlap over 6 cm count as deep; `held*` skips the first 0.25 s and the exit.
- A pop is one of 11 joints per man changing its per-frame movement by more than 4.6 cm at 60 Hz, summed over both men.
- Touch is the share of hands within about 7 cm of the other man.
- Drift is the distance from the pelvis to the simulated spot.
