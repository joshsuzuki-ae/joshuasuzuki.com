# Camera director

An exploration of gameplay and replay cameras for QB1. It only reads the simulation.

Needs `js/gameday/interpolate.js` from the smoothness branch. Yards, z up, as in `js/gameday` and the render prototype.

## Gameplay

```js
import { createDirector, applyPose } from "./gfx/explore/camera/index.js";

const director = createDirector(); // { preset, safe, scale }

// Each display frame. `frame` comes from createInterpolator().sample(), or null.
const pose = director.update(state, frame, { dt, aspect, safe, cut });
applyPose(camera, pose);
world.draw({ state, now, focus: pose.focus, cut: pose.cut }, camera);
```

- `safe`: `{ left, right, top, bottom }` as fractions of the screen, measured from the top left. Fix it before the snap; changes during the play are ignored.
- `cut`: jump instead of easing. `mode: "all22"`, `huddle: true`, `routes` (pre-snap route art), `scale` (players drawn larger than life).
- The pose is `{ x, y, z, lx, ly, lz, fov, roll, cut, shot, subject, focus }`, the same shape `js/gameday/rigs.js` uses. The object is reused each frame.
- While the quarterback reads, the camera follows the offense and where the defense lined up. It does not follow defenders after the snap, so it gives nothing away that vision hides.

## Replay

```js
const replay = createReplay(state, app.frames, { aspect, recent }); // ~40 ms, once
const at = replay.sample(seconds);
applyFrame(app.frames[at.tape.step]);
applyPose(camera, at.pose);
clock += dt * at.speed;
world.draw({ ...at.view, now: clock, focus: at.pose.focus, cut: at.pose.cut, lines: false }, camera);
```

`replay` holds `story`, `shots`, `duration` and `notable`. Options: `style` (`directed`, `fixed`, `single`), `force` (one kind from `SHOTS`), `recent` (kinds shown lately), `sun`, `steady`, `aftermath`.

With `aftermath` on (the default) the last shot runs under a second past the whistle so the tackle is seen. `at.view` then holds a copy of the state, which starts the renderer's aftermath again. When the host goes back to live play afterward, players start that aftermath over, so cover the return with a cut or pass `aftermath: false`.

## Viewer

Serve the repository root and open `/qb/gfx/explore/camera/`. Query: `play=cross|deep|...|date,book,pick`, `cam=<preset>|replay[:style]|shot:<kind>`, `vision`. Keys: Space pauses, R restarts, I switches to replay, V shows vision. `startViewer(makeWorld)` in `viewer.js` hosts it on another renderer.
