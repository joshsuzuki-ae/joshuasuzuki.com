// Leaving the teach tape hands the picture back to the replay's own cameras
// (qb/fp/js/camera/replay.js). The game goes straight from the tape into
// the looping replay, with the replay active throughout.
import test from "node:test";
import assert from "node:assert/strict";
import { replayAngles } from "../qb/fp/js/camera/replay.js";
import { played, rig, PLAYS_OF } from "./qb-camera-plays.js";

const P = played(...PLAYS_OF.deep);
const KEYS = ["x", "y", "z", "yaw", "pitch", "roll", "fov"];
const pose = (c) => KEYS.map((k) => c[k]);
const extra = (R) => JSON.parse(JSON.stringify(R.cam.extra || {}));
const hidden = (R) => {
  const into = new Set();
  R.cam.hide(into);
  return [...into].sort();
};
const tape = (i) => ({ i, beats: [], tele: null, speed: 0.5 });

function fakeCast() {
  const cut = { ready: true, failed: false, work() {}, shotAt: () => "Sideline", hide: (t, into) => into.add("hidden-by-cut"), at: (t, shape, dt, fresh, out) => Object.assign(out, { x: -10, y: 30 + t, z: 8, yaw: 0, pitch: -0.2, roll: 0, fov: 30, fx: 20, fy: 30, cut: false, shot: "Sideline", hideNearPost: true, lens: { dof: 1 } }) };
  return { size: { w: 1280, h: 720 }, isNew: true, building: false, world: { world: { fpReplay: () => cut } } };
}

// What the replay shows through every angle.
function walk(R) {
  const seen = [];
  R.start(10);
  R.view.mode = "sky";
  R.view.snapped = true;
  for (const id of ["all22", "helmet", "broadcast", "all22"]) {
    if (id !== "all22" || seen.length) assert.equal(replayAngles.select(id), true);
    for (let k = 0; k < 3; k++) {
      R.app.loopReplay.i += 20;
      const c = R.tick();
      assert.deepEqual(pose(c), pose(R.view), `${id} is drawn from its own camera`);
      seen.push({ id, c: pose(c), extra: extra(R), hidden: hidden(R) });
    }
  }
  return seen;
}

test("the replay after the teach tape is drawn as if no tape had played", () => {
  const want = walk(rig(P, fakeCast()));
  assert.ok(want.some((w) => w.hidden.includes("hidden-by-cut")));
  for (const mode of ["sky", "helmet"]) {
    const R = rig(P, fakeCast());
    R.start(40);
    R.tick();
    R.app.replay = tape(60);
    R.view.mode = mode;
    R.view.snapped = true;
    R.tick();
    R.app.replay.i = 90;
    R.tick();
    R.app.replay = null;
    assert.deepEqual(walk(R), want, `after a tape seen from ${mode}`);
    // And again on the same play.
    R.app.replay = tape(30);
    R.tick();
    R.app.replay = null;
    assert.deepEqual(walk(R), want, "after a second tape");
  }
});

test("a teach tape opened before the replay starts hands back the same way", () => {
  const R = rig(P);
  R.app.replay = tape(60);
  R.tick();
  R.app.replay = null;
  const c = R.tick();
  assert.deepEqual(pose(c), pose(R.view));
  const F = rig(P);
  assert.deepEqual(pose(c), pose(F.tick()));
  assert.deepEqual(extra(R), extra(F));
});
