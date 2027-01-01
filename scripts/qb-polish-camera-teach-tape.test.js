// The teach tape's camera (qb/fp/js/camera/teach*.js).
import test from "node:test";
import assert from "node:assert/strict";
import * as T from "../qb/fp/js/camera/replay-tape.js";
import { teachBeats, learnMarks, kindOf } from "../qb/fp/js/camera/teach-beats.js";
import { bakeTeach, teachArea, labelSize } from "../qb/fp/js/camera/teach-path.js";
import { coveredBy, createTeachRoom } from "../qb/fp/js/camera/teach-room.js";
import { createTeach } from "../qb/fp/js/camera/teach.js";
import { createSnapFlow } from "../qb/js/app/snap-flow.js";
import { createGameEvents } from "../qb/js/app/game-events.js";
import { createTapeControl } from "../qb/fp/js/hud/result-tape.js";
import { plays, rig, KEYS, DT } from "./qb-camera-plays.js";
import { PINS, pinned } from "./qb-camera-pins.js";

const PLAYS = plays();
const DEEP = PLAYS[0];
const SIZES = [
  { w: 1280, h: 720, under: 0.285, over: 0.078 },
  { w: 390, h: 844, under: 0.31, over: 0.052, touch: true },
  { w: 844, h: 390, under: 0.32, over: 0.11, touch: true },
  { w: 1920, h: 1080, under: 0.12, over: 0.065 },
].map((s) => ({ ...s, aspect: s.w / s.h, side: 0, calm: false }));

// A grade whose best read is another man than the one thrown to.
const entryOf = ({ play }) => {
  const j = play.routes.find((r) => r !== play.target);
  return { grade: { best: j === undefined ? null : { id: play.all[j].id }, notes: [] } };
};

// The real flow and transport over a recorded play.
function tapeOf(P) {
  const noop = () => {};
  const clock = { t: 1000 };
  const app = { game: {}, scenario: {}, state: P.s, paused: false, frames: P.frames, replay: null, loopReplay: null, eventsSeen: 0, lastPhase: "dead", lastEntry: entryOf(P), recorded: true };
  let ctl;
  const ui = { refresh: noop, closeMenu: noop, loading: noop, loaded: noop, gameReady: noop, summary: noop, snapStarting: noop, snapStarted: noop, bark: noop, banner: noop, shake: noop, cheer: noop, lowerThird: noop, dots: noop, replayStarted: noop, tape: (b) => ctl.reached(!!b), radio: { call: noop, relay: noop, said: noop, cut: noop, hide: noop } };
  const flow = createSnapFlow({ app, events: createGameEvents(), oracle: { analyze: async () => null, daily: async () => null }, prefs: { playbook: "reid" }, savePrefs: noop, tendencies: { observe: noop }, dateKey: "2026-12-31", ui, clock: { now: () => clock.t, later: () => 1, cancel: noop } });
  ctl = createTapeControl({ app, flow, now: () => clock.t, dt: DT });
  flow.startReplay();
  ctl.attach();
  const step = () => {
    clock.t += DT * 1000;
    if (app.replay && app.replay.holdUntil && app.replay.holdUntil !== Infinity) clock.t = app.replay.holdUntil + 1;
    flow.tick(DT, clock.t);
  };
  return { app, flow, ctl, step };
}

const inside = (c, sh, x, y, z) => {
  const a = teachArea(sh), p = T.project(c, sh.aspect, x, y, z);
  return p.d > 0 && p.u >= 0 && p.u <= 1 && p.v >= a.top && p.v <= a.bottom;
};
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const same = (a, b, why) => KEYS.forEach((k) => assert.ok(Math.abs(a[k] - b[k]) < 1e-6, `${why}: ${k} ${a[k]} vs ${b[k]}`));

test("beats and marks worked out from the tape are the ones the flow shows", () => {
  for (const P of PLAYS) {
    const { app, flow, ctl } = tapeOf(P);
    const beats = teachBeats(P.play, app.lastEntry, app.replay.beats);
    assert.deepEqual(teachBeats(P.play, app.lastEntry, []), beats, "the same once the flow has used its beats up");
    assert.deepEqual(beats.map((b) => b.kind), ctl.beats.map((b) => kindOf(b.title)));
    beats.forEach((b, k) => {
      ctl.jump(k);
      for (let n = 0; n < 4 && !app.replay.tele; n++) flow.tick(DT, 0);
      assert.ok(Math.abs(Math.floor(app.replay.i) - b.i) <= 2, `${b.kind} at ${b.i}, flow at ${app.replay.i}`);
      assert.equal(app.replay.tele.length, b.marks.length, b.kind);
      app.replay.tele.forEach((m, n) => assert.ok(Math.hypot(m.x - b.marks[n].x, m.y - b.marks[n].y) < 0.5, `${b.kind} ${m.label}`));
      assert.equal(learnMarks(P.play, beats, app.replay.i, app.replay.tele), false);
    });
    flow.stopReplay();
  }
});

test("every mark, its label and the backfield sit in the open picture", () => {
  for (const P of PLAYS) {
    const { play } = P;
    const beats = teachBeats(play, entryOf(P));
    for (const sh of [...SIZES, { ...SIZES[0], calm: true }]) {
      const path = bakeTeach(play, beats, sh);
      const a = teachArea(sh);
      for (const b of beats) {
        const c = path.at(b.t);
        const why = `${play.kind} ${b.kind} ${sh.w}x${sh.h}${sh.calm ? " calm" : ""}`;
        assert.ok(inside(c, sh, play.px(play.qb, b.i), play.py(play.qb, b.i), 0), `${why}: quarterback`);
        for (const m of b.marks) {
          assert.ok(inside(c, sh, m.x, m.y, 0), `${why}: ${m.label}`);
          const z = labelSize(m.label, sh.w, sh.h, sh.touch);
          const p = T.project(c, sh.aspect, m.x, m.y, m.label === "ball" ? 0.55 : 2.1);
          const x = p.u * sh.w, y = p.v * sh.h - z.lift;
          assert.ok(x - z.w / 2 >= 0 && x + z.w / 2 <= sh.w && y - z.h >= a.top * sh.h && y <= a.bottom * sh.h, `${why}: label ${m.label}`);
        }
        if (b.kind === "look" && sh.aspect > 1) for (let j = 0; j < play.n; j++) assert.ok(inside(c, sh, play.px(j, b.i), play.py(j, b.i), 1), `${why}: man ${j}`);
      }
      if (play.thrown && !play.away) {
        for (let t = play.release + 0.1; t < play.arrive; t += 0.1) {
          const B = play.ball(t);
          assert.ok(inside(path.at(t), sh, B.x, B.y, B.z), `${play.kind} ball at ${t.toFixed(1)} ${sh.w}x${sh.h}`);
        }
      }
    }
  }
});

test("the camera rests on each beat and moves smoothly between them", () => {
  for (const P of PLAYS) {
    const { play } = P;
    const beats = teachBeats(play, entryOf(P));
    const path = bakeTeach(play, beats, SIZES[0]);
    for (const b of beats) {
      const c = path.at(b.t);
      assert.ok(gap(c, path.at(Math.max(0, b.t - DT))) < 0.03 && gap(c, path.at(b.t + DT)) < 0.03, `${play.kind}: moving on ${b.kind}`);
    }
    let prev = path.at(0), v0 = null;
    for (let i = 0.5; i <= play.last; i += 0.5) {
      const c = path.at(i / 60);
      const v = [c.x - prev.x, c.y - prev.y, c.z - prev.z];
      assert.ok(Math.hypot(...v) < 1, `${play.kind}: jumps at ${i}`);
      if (v0) assert.ok(Math.hypot(v[0] - v0[0], v[1] - v0[1], v[2] - v0[2]) < 0.15, `${play.kind}: jolts at ${i}`);
      assert.ok(c.z > 4 && c.z < 50 && c.y > -40, `${play.kind}: stands clear of the stands`);
      prev = c;
      v0 = v;
    }
  }
});

test("reduced motion holds one framing where it can", () => {
  const P = pinned(PINS.calmTape);
  const beats = teachBeats(P.play, entryOf(P));
  const path = bakeTeach(P.play, beats, { ...SIZES[0], calm: true });
  same(path.at(0), path.at(P.play.len), "calm");
});

// The host with a real tape under it.
function hosted(P, more = {}) {
  const F = tapeOf(P);
  const R = rig(P, { size: { w: 1280, h: 720 } }, more);
  R.room.under = 0;
  R.app.lastEntry = F.app.lastEntry;
  R.app.replay = F.app.replay;
  return { ...F, R };
}

test("the host films the tape and a moment looks the same however it is reached", () => {
  const { R, ctl, step, app } = hosted(DEEP, { ctx: { under: 0.28 } });
  const c0 = R.tick();
  same(c0, R.view, "view carries the pose");
  assert.equal(R.view.snapped, false);
  assert.equal(R.view.shake, 0);
  assert.ok(!("art" in R.cam.extra) && R.cam.extra.lens === false && R.cam.extra.focus.length === 2);
  let ran = null;
  while (app.replay.i < 150) {
    step();
    const c = R.tick();
    if (!ran && app.replay.i >= 90 && Number.isInteger(app.replay.i)) ran = { i: app.replay.i, c };
  }
  ctl.pause();
  const held = R.tick();
  same(held, R.tick(), "paused");
  ctl.seek((ran.i + 1) / 60);
  same(ran.c, R.tick(), "sought where it ran");
  ctl.seek(1);
  const s1 = R.tick();
  ctl.seek(2);
  R.tick();
  ctl.seek(1);
  same(s1, R.tick(), "sought again");
  ctl.jump(3);
  R.app.cut = false;
  const c3 = R.tick();
  assert.equal(R.app.cut, true, "a long jump cuts");
  ctl.jump(0);
  R.tick();
  ctl.jump(3);
  same(c3, R.tick(), "jumped again");
  const { play } = DEEP;
  const i = Math.floor(app.replay.i);
  assert.ok(inside(c3, { aspect: 16 / 9, under: 0.28, over: 0.08 }, play.px(play.qb, i), play.py(play.qb, i), 0), "honors ctx.under");
});

test("V shows the helmet and comes back; the end hands the view back", () => {
  const { R, ctl, app, flow } = hosted(DEEP);
  ctl.jump(2);
  const sky = R.tick();
  R.view.mode = "helmet";
  R.view.snapped = true;
  R.app.cut = false;
  const eyes = R.tick();
  assert.ok(eyes.z < 4 && R.app.cut);
  assert.equal(R.cam.extra, undefined);
  const hidden = new Set();
  R.cam.hide(hidden);
  assert.ok(hidden.has(DEEP.s.qb.id));
  R.view.mode = "sky";
  R.view.snapped = true;
  same(sky, R.tick(), "back from the helmet");
  R.cam.hide(hidden);
  assert.equal(hidden.size, 0);
  flow.stopReplay();
  R.app.replay = app.replay;
  R.active = false;
  assert.equal(R.cam.update(DEEP.s, DT), false);
  assert.equal(R.view.snapped, true);
  assert.equal(R.cam.aim({}), false);
});

// A stand-in element.
const el = (top, bottom, more = {}) => ({ hidden: false, children: [], getBoundingClientRect: () => ({ top, bottom, left: 100, right: 1180, width: 1080, height: bottom - top }), ...more });

test("the caption is measured off the page and the larger room wins", () => {
  const size = { w: 1280, h: 720 };
  const stage = el(0, 720);
  let top = 520;
  const cap = { hidden: false, children: [], parentElement: stage, getBoundingClientRect: () => ({ top, bottom: 700, left: 100, right: 1180, width: 1080, height: 700 - top }) };
  assert.ok(Math.abs(coveredBy(cap, size).under - 200 / 720) < 1e-9);
  assert.deepEqual(coveredBy(null, size), { under: 0, over: 0 });
  assert.deepEqual(coveredBy(el(500, 700, { hidden: true }), size), { under: 0, over: 0 });
  assert.ok(Math.abs(coveredBy(el(0, 720, { parentElement: stage, children: [el(600, 700)] }), size).under - 120 / 720) < 1e-9, "a wrapper is read through its parts");
  assert.ok(Math.abs(coveredBy(el(60, 120, { parentElement: stage }), size).over - 120 / 720) < 1e-9);
  const room = createTeachRoom(cap);
  const tape = {};
  room.read(tape, size, 1);
  top = 600;
  assert.ok(Math.abs(room.read(tape, size, 2).under - 200 / 720) < 1e-9, "only grows within a tape");
  assert.ok(Math.abs(room.read({}, size, 2).under - 120 / 720) < 1e-9);

  const at = (more) => {
    const { R, ctl } = hosted(DEEP, more);
    ctl.jump(3);
    return R.tick();
  };
  top = 520;
  same(at({ caption: cap }), at({ ctx: { under: 200 / 720 } }), "measured equals given");
  same(at({ caption: cap, ctx: { under: 0.1 } }), at({ ctx: { under: 200 / 720 } }), "the larger wins");
  assert.ok(gap(at({}), at({ caption: cap })) > 0.5, "room moves the camera");
});

test("a growing caption eases the camera over, and an unforeseen mark is taken in", () => {
  const ctx = { under: 0.15 };
  const { R, ctl, app } = hosted(DEEP, { ctx });
  ctl.jump(2);
  const a = R.tick();
  ctx.under = 0.3;
  const b = R.tick();
  let c = b;
  for (let n = 0; n < 60; n++) c = R.tick();
  assert.ok(gap(a, c) > 0.3 && gap(a, b) < gap(a, c) * 0.2, "eases");
  const { play } = DEEP;
  const i = Math.floor(app.replay.i);
  const far = { x: play.px(play.qb, i) > 26 ? 3 : 50, y: play.los + 25, label: "new" };
  app.replay.tele = [...app.replay.tele, far];
  for (let n = 0; n < 60; n++) c = R.tick();
  assert.ok(inside(c, { aspect: 16 / 9, under: 0.3, over: 0.08 }, far.x, far.y, 0));
});

test("a tape it cannot read is left to view.js", () => {
  const R = rig(DEEP);
  R.app.replay = {};
  assert.equal(R.cam.update(DEEP.s, DT), false);
  const t = createTeach({ app: { replay: { i: 0 } }, view: {} }, () => null);
  assert.equal(t.update(DEEP.s, DT), false);
  assert.equal(t.aim({}), false);
  assert.equal(t.extra, undefined);
  t.leave();
});
