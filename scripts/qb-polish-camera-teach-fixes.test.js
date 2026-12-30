// Thrown-away balls, close helmet beats, the closing beat and the near goal
// post on the teach tape (qb/fp/js/camera/teach*.js).
import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../qb/fp/js/camera/replay-tape.js";
import { teachBeats, learnMarks } from "../qb/fp/js/camera/teach-beats.js";
import { bakeTeach, teachArea } from "../qb/fp/js/camera/teach-path.js";
import { bakeTeachHelmet } from "../qb/fp/js/camera/teach-helmet.js";
import { bakeHelmet } from "../qb/fp/js/camera/replay-helmet.js";
import { postCrosses } from "../qb/fp/js/camera/teach-post.js";
import { closingBeat } from "../qb/fp/js/hud/result-tape-model.js";
import { played, rig, PLAYS_OF, DT } from "./qb-camera-plays.js";

const SIZES = [
  { w: 1280, h: 720, under: 0.15, over: 0.078 },
  { w: 390, h: 844, under: 0.19, over: 0.066, touch: true },
  { w: 844, h: 390, under: 0.277, over: 0.144, touch: true },
].map((s) => ({ ...s, aspect: s.w / s.h, side: 0, calm: false }));

const AWAY = [played(...PLAYS_OF.away), played("2027-01-13", "shanahan", "away")];
const DEEP = played(...PLAYS_OF.deep);
const SACK = played(...PLAYS_OF.sack);
const RUN = played(...PLAYS_OF.scramble);
const entryOf = ({ play }) => {
  const j = play.routes.find((r) => r !== play.target);
  return { grade: { best: j === undefined ? null : { id: play.all[j].id }, notes: [] } };
};

test("a thrown-away ball stays in view through its flight, in one smooth move", () => {
  for (const P of AWAY) {
    const { play } = P;
    assert.ok(play.away);
    const beats = teachBeats(play, entryOf(P));
    for (const sh of [...SIZES, { ...SIZES[0], calm: true }, { ...SIZES[1], calm: true }]) {
      const path = bakeTeach(play, beats, sh);
      const a = teachArea(sh);
      const why = `${sh.w}x${sh.h}${sh.calm ? " calm" : ""}`;
      let prev = null, v0 = null;
      for (let t = play.release; t < play.arrive; t += DT / 2) {
        const c = path.at(t), B = play.ball(t), p = T.project(c, sh.aspect, B.x, B.y, B.z);
        assert.ok(p.d > 0 && p.u >= 0 && p.u <= 1 && p.v >= a.top && p.v <= a.bottom, `${why}: ball at ${t.toFixed(2)}`);
        if (prev) {
          const v = [c.x - prev.x, c.y - prev.y, c.z - prev.z];
          assert.ok(Math.hypot(...v) < 1, `${why}: jumps at ${t.toFixed(2)}`);
          if (v0) assert.ok(Math.hypot(v[0] - v0[0], v[1] - v0[1], v[2] - v0[2]) < 0.1, `${why}: jolts at ${t.toFixed(2)}`);
          v0 = v;
        }
        prev = c;
      }
    }
  }
});

test("the helmet view shares one turn across beats that nearly coincide", () => {
  const { play } = DEEP;
  const base = bakeHelmet(play, SIZES[0]);
  const t = 1;
  const c = base.at(t);
  // A mark just off the side of the view, which the look turns to take in.
  const off = Math.atan(T.tanHalf(c.fov) * SIZES[0].aspect) + 0.25;
  const mark = { x: c.x + 20 * Math.cos(c.yaw + off), y: c.y + 20 * Math.sin(c.yaw + off), label: "deep", who: -1 };
  const beat = (kind, at, marks) => ({ kind, t: at, i: Math.round(at * 60), marks });
  const added = (path, at) => T.wrap(path.at(at).yaw - base.at(at).yaw);
  for (const gap of [0, DT, 0.15]) {
    const path = bakeTeachHelmet(play, [beat("look", 0, []), beat("confirm", t, [mark]), beat("release", t + gap, [])], SIZES[0]);
    assert.ok(added(path, t) > 0.2, "turns to the mark");
    assert.ok(Math.abs(added(path, t + gap) - added(path, t)) < 0.02, `holds the turn across ${gap}`);
    let prev = added(path, 0);
    for (let i = 1; i <= play.last; i++) {
      const now = added(path, i / 60);
      assert.ok(Math.abs(now - prev) * 60 < 2, `snaps at ${i / 60} with gap ${gap}`);
      prev = now;
    }
  }
  // Beats well apart keep turns of their own.
  const apart = bakeTeachHelmet(play, [beat("confirm", t, [mark]), beat("release", t + 1.5, [])], SIZES[0]);
  assert.ok(Math.abs(added(apart, t + 1.5)) < 0.01);
});

test("the mark of the closing beat is foreseen", () => {
  for (const P of [SACK, RUN]) {
    const { s, play, frames } = P;
    const entry = entryOf(P);
    const given = [{ t: 0.02, title: "Pre-snap" }, { t: Math.max(0.3, s.confirmT || 0.4), title: "Confirm" }];
    const close = closingBeat(given, s, entry, frames.length * DT);
    assert.ok(close, play.kind);
    const beats = teachBeats(play, entry, [...given, close]);
    const last = beats[beats.length - 1];
    assert.equal(last.kind, "other");
    play.all.forEach((p, j) => {
      p.x = play.px(j, last.i);
      p.y = play.py(j, last.i);
    });
    const tele = close.tele();
    assert.equal(last.marks.length, 1);
    assert.equal(last.marks[0].label, tele[0].label);
    assert.ok(Math.hypot(last.marks[0].x - tele[0].x, last.marks[0].y - tele[0].y) < 0.01);
    assert.equal(learnMarks(play, beats, last.i, tele), false);
  }
});

// The same tape played from another line of scrimmage.
function movedTo(P, los) {
  const dy = los - P.s.los;
  const n = P.play.n;
  const frames = P.frames.map((F) => {
    const G = Float32Array.from(F);
    for (let j = 0; j <= n; j++) G[j * T.SLOTS + 1] += dy;
    return G;
  });
  const s = { ...P.s, los };
  return { s, frames, play: T.readPlay(s, frames) };
}

test("the near goal post is left out for the whole tape only where it crosses the play", () => {
  const low = movedTo(SACK, 2), high = movedTo(SACK, 50);
  const hides = ({ play }, sh) => {
    const beats = teachBeats(play, null);
    return postCrosses(play, beats, bakeTeach(play, beats, sh).at, sh);
  };
  assert.equal(hides(low, SIZES[0]), true);
  assert.equal(hides(high, SIZES[0]), false);

  const R = rig(low);
  R.app.replay = { i: 0, beats: [], tele: null, speed: 0.5 };
  R.tick();
  assert.equal(R.cam.extra.hideNearPost, true);
  R.app.replay.i = 100;
  R.room.under = 0.3;
  for (let k = 0; k < 50; k++) R.tick();
  assert.equal(R.cam.extra.hideNearPost, true);
  R.view.mode = "helmet";
  R.view.snapped = true;
  R.tick();
  assert.equal(R.cam.extra, undefined);
  R.view.mode = "sky";
  R.view.snapped = true;
  R.tick();
  assert.equal(R.cam.extra.hideNearPost, true);

  const F = rig(high);
  F.app.replay = { i: 0, beats: [], tele: null, speed: 0.5 };
  F.tick();
  assert.equal(F.cam.extra.hideNearPost, false);
});

test("the replay after the tape is drawn with its own camera", () => {
  const low = movedTo(SACK, 2);
  const R = rig(low);
  R.app.replay = { i: 60, beats: [], tele: null, speed: 0.5 };
  R.tick();
  assert.equal(R.cam.extra.hideNearPost, true);
  R.app.replay = null;
  R.start(10);
  R.view.snapped = true;
  for (let k = 0; k < 3; k++) {
    R.app.loopReplay.i += 30;
    const c = R.tick();
    for (const key of ["x", "y", "z", "yaw", "pitch", "fov"]) assert.equal(c[key], R.view[key], key);
  }
  assert.equal(R.cam.extra.lens, false);
  // The same replay without a tape before it, or the plain stopgap.
  const F = rig(low);
  F.start(100);
  F.tick();
  assert.ok(!R.cam.extra.hideNearPost || R.cam.extra.hideNearPost === F.cam.extra.hideNearPost);
  R.view.mode = "helmet";
  R.view.snapped = true;
  assert.equal(R.tick().z, R.view.z);
  const hidden = new Set();
  R.cam.hide(hidden);
  assert.ok(hidden.has(low.s.qb.id));
  assert.ok(!R.cam.extra || R.cam.extra.lens === undefined);
});
