// The hooks the camera pieces meet at.
import test from "node:test";
import assert from "node:assert/strict";
import { DT, PLAYS_OF, played, build, rig, snap, camera, play, WORLD, SHAPES } from "./qb-camera-plays.js";
import { replayAngles } from "../qb/fp/js/camera/replay.js";
import { createCarryOn, paceAfter } from "../qb/fp/js/camera/carry-on.js";
import { venueOf } from "../qb/fp/js/camera/venue.js";
import { rest } from "../qb/fp/js/camera/replay-tape.js";
import { replayViewState, createStateOverlay } from "../qb/fp/js/view.js";
import { createReplay } from "../qb/gfx/camera/replay.js";

const P = played(...PLAYS_OF.best);

test("a staged director may move its cameras and weigh them", () => {
  const seen = [];
  const stage = {
    home: () => 1,
    shot: (kind, S, ctx, def) => { seen.push(kind); return { S: { ...S, eye: () => [ctx.key.x + 10, ctx.key.y - 10, 12] }, def }; },
    cands: (list, beat, kinds, home) => [[kinds[0], home, 0]],
    lean: () => 0.5,
  };
  const r = createReplay(P.s, P.frames, { stage, aftermath: false });
  assert.ok(seen.length && r.shots.length);
  for (const s of r.shots) {
    assert.equal(s.lean, 0.5);
    assert.ok(Math.abs(s.poseAt(0).z - 12) < 1e-6);
  }
});

test("a host's edit can run its last shot on past the tape", () => {
  const edit = (tape, A, kit) => kit.add({ type: "run", subject: A.subject, t0: A.start, t1: A.end, key: A.keyT, frame: kit.one(A.subject, null, 4), prefer: { hard: 1 }, tail: 1 });
  for (const aftermath of [false, true]) {
    const r = createReplay(P.s, P.frames, { edit, aftermath, whistle: true });
    const s = r.shots[0];
    assert.ok(Math.abs(s.dur - (s.t1 - s.t0) - 1) < 0.02);
    assert.equal(s.of.tail, 1);
    assert.ok(r.tape.P);
  }
  const d = build(P);
  assert.ok(d.tail >= 0);
});

test("the world's clock follows a paced aftermath", () => {
  const c = createCarryOn(), lp = { i: P.play.last, hold: 1, paused: false };
  const app = { loopReplay: lp, frames: P.frames, replay: null };
  const pace = { t: 0 };
  paceAfter(lp, pace);
  c.frame(P.s, app, false, false);
  assert.equal(c.clock(1000), 1000);
  pace.t = 0.5;
  c.frame(P.s, app, false, false);
  assert.equal(c.clock(5000), 1500);
  paceAfter(lp, null);
  c.frame(P.s, app, false, false);
  assert.equal(c.clock(5000), 5000);
});

test("the replay cameras read the venue and still film in one", () => {
  const world = { ...WORLD, parts: { stadium: { venue: "open", bowl: { hw: 39.67, hl: 74, depth: 66, top: 55 } }, theme: { homeKey: "PIT" } } };
  const picture = { size: { w: 1280, h: 720 }, isNew: true, building: false, world: { world } };
  assert.equal(venueOf(picture).kind, "open");
  assert.equal(venueOf({ size: {} }), null);
  const R = rig(P, picture);
  R.start(30);
  assert.ok(Number.isFinite(R.tick().z));
  replayAngles.select("helmet");
  assert.ok(Number.isFinite(R.tick(DT).z));
});

test("a path brought to rest stops on its last sample", () => {
  const a = rest(Float64Array.from({ length: 100 }, (_, i) => i), 30, 1);
  assert.ok(a[99] - a[98] < 0.01 && a[50] === 50);
  play(snap(), [camera()], { after: 5 });
  assert.ok(SHAPES.length);
});

test("a replayed state keeps the play's result aside", () => {
  const overlay = createStateOverlay();
  for (const o of [null, overlay, overlay]) {
    const d = replayViewState(P.s, { t: 0.5, phase: "live" }, o);
    assert.equal(d.result, null);
    assert.equal(d.carrier, null);
    assert.equal(d.keptResult, P.s.result);
    assert.equal(d.keptCarrier, P.s.carrier || null);
  }
});
