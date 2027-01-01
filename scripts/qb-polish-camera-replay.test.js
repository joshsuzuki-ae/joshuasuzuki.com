// First person's post-whistle replay cameras (qb/fp/js/camera/replay*.js).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createGame, startSnap, nextScenario } from "../qb/js/sim/game.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { command, createSnap, step } from "../qb/js/sim/engine.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { unpack } from "../qb/js/app/first-snaps.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import { createView } from "../qb/fp/js/view.js";
import * as T from "../qb/fp/js/camera/replay-tape.js";
import { bakeFilm } from "../qb/fp/js/camera/replay-film.js";
import { bakeHelmet, restoreShifts, HELMET_CAM } from "../qb/fp/js/camera/replay-helmet.js";
import { replayAngles, connectReplay } from "../qb/fp/js/camera/replay.js";
import { createCarryOn, glidesIn } from "../qb/fp/js/camera/carry-on.js";
import { PINS, pinned } from "./qb-camera-pins.js";

const DT = 1 / 60;
const PHASES = ["live", "air", "yac", "dead"];

// The tape as snap-flow records it.
function record(s, frames) {
  const all = [...s.offense, ...s.defense];
  const f = new Float32Array(all.length * 7 + 5);
  all.forEach((p, i) => f.set([p.x, p.y, p.facing, p.vx, p.vy, p.down > 0 ? p.down : 0, -1], i * 7));
  f.set([s.ball.x ?? 0, s.ball.y ?? 0, s.ball.z ?? 0, s.ball.state === "air" ? 1 : 0, PHASES.indexOf(s.phase)], all.length * 7);
  frames.push(f);
}

function played(dateKey, playbook, how) {
  const day = JSON.parse(fs.readFileSync(new URL(`./fixtures/first-snaps/${dateKey}.json`, import.meta.url), "utf8"));
  const prebuilt = unpack(day.books[playbook]);
  const game = createGame("daily", KNOBS, { dateKey, playbook, prebuilt, snapOptions: { ...SNAP_OPTIONS, playerEyes: true } });
  const s = startSnap(game, nextScenario(game));
  const an = prebuilt.scenarios[0].analysis;
  const reads = an.reads.filter((r) => /^o_/.test(r.id) && Number.isFinite(r.idealT));
  const read = how === "deep" ? [...reads].sort((a, b) => (b.air || 0) - (a.air || 0))[0] : reads.find((r) => r.id === an.bestId) || reads[0];
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    command(s, { type: "hut" });
    step(s);
  }
  const frames = [];
  let done = how === "hold";
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    if (!done && s.phase === "live") {
      if (how === "run") {
        if (s.t > 1.2) {
          done = true;
          command(s, { type: "run", decidedAt: s.t });
        }
      } else {
        command(s, { type: "look", id: read.id });
        if (s.t >= read.idealT) {
          done = true;
          command(s, how === "away" ? { type: "throwAway" } : { type: "throw", id: read.id, throwType: how === "deep" ? "touch" : "bullet" });
        }
      }
    }
    step(s);
    record(s, frames);
  }
  assert.equal(s.phase, "dead");
  return { s, frames, play: T.readPlay(s, frames) };
}

function handedOff() {
  const s = createSnap({ seed: 7, knobs: KNOBS, auto: false, ballX: 26.67, dir: 1, formation: "iPro", concept: "zoneRun", runType: "wideZone", kill: "stick", coverage: "cover3", los: 40, down: 1, togo: 10, ...SNAP_OPTIONS, playerEyes: true });
  command(s, { type: "set" });
  const frames = [];
  let film = null;
  for (let i = 0; i < 900 && !(film && film.done); i++) {
    if (i === 10) command(s, { type: "snap" });
    if (film) film.step(DT);
    else step(s, DT);
    if (s.phase !== "presnap") record(s, frames);
    if (!film && s.phase === "dead") film = createRunFilm(s);
  }
  s.phase = "dead";
  return { s, frames, play: T.readPlay(s, frames) };
}

const PLAYS = [played("2026-12-31", "reid", "deep"), played("2026-12-29", "mccarthy", "best"), played("2027-01-03", "mcvay", "best"), played("2027-01-01", "shanahan", "deep"), played("2026-12-30", "shanahan", "hold"), played("2026-12-28", "shanahan", "run"), played("2026-12-28", "mcvay", "away"), handedOff()];
const SHAPES = [
  { aspect: 16 / 9, under: 0.22, over: 0.08 },
  { aspect: 16 / 10, under: 0.18, over: 0.06 },
  { aspect: 1366 / 650, under: 0.24, over: 0.09 },
  { aspect: 390 / 844, under: 0.2, over: 0.05 },
  { aspect: 844 / 390, under: 0.22, over: 0.11 },
  { aspect: 16 / 9, under: 0.19, over: 0.08, side: 0.31 },
];
const KEYS = ["x", "y", "z", "yaw", "pitch", "roll", "fov"];
const finite = (c) => KEYS.every((k) => Number.isFinite(c[k]));
const inside = (c, shape, x, y, z, slack = 0.01) => {
  const a = T.openArea(shape);
  const p = T.project(c, shape.aspect, x, y, z);
  return p.d > 0 && p.u > a.left - slack && p.u < a.right + slack && p.v > a.top - slack && p.v < a.bottom + slack;
};
const goOf = (p) => (p.thrown ? p.release : p.handed ? p.handoff : p.takeoff >= 0 ? p.takeoff : 0);

test("the tape is read for its moments", () => {
  const { play } = PLAYS[1];
  assert.ok(play.thrown && play.release > 0 && play.arrive > play.release);
  assert.ok(PLAYS[7].play.handed && PLAYS[7].play.subject !== PLAYS[7].play.qb);
  assert.equal(T.readPlay(PLAYS[0].s, []), null);
  assert.equal(T.readPlay(PLAYS[0].s, [new Float32Array(3)]), null);
  // A tape of one frame still bakes.
  const one = T.readPlay(PLAYS[0].s, PLAYS[0].frames.slice(-1));
  assert.ok(finite(bakeFilm(one, SHAPES[0]).at(0)));
  assert.ok(finite(bakeHelmet(one, SHAPES[0]).at(0)));
});

test("All-22 holds the formation at the snap and the play after it, clear of the interface", () => {
  for (const { play } of PLAYS) {
    for (const shape of SHAPES) {
      const cam = bakeFilm(play, shape);
      const c = cam.at(0);
      let seen = 0;
      for (let j = 0; j < play.n; j++) if (inside(c, shape, play.px(j, 0), play.py(j, 0), 1)) seen++;
      if (shape.aspect > 1.2 && !shape.side) assert.equal(seen, play.n, `${play.kind} ${shape.aspect}: whole formation`);
      else assert.ok(seen >= 12, `${play.kind}: ${seen} seen at the snap`);
      let was = null;
      for (let i = 0; i <= play.last; i += 3) {
        cam.at(i * DT, c);
        assert.ok(finite(c) && c.z > 8 && c.y > -45, "stands clear of the stands");
        if (was) assert.ok(Math.hypot(c.x - was.x, c.y - was.y, c.z - was.z) < 4, "moves without a jump");
        was = { ...c };
        if (!play.away && i * DT >= goOf(play)) assert.ok(inside(c, shape, play.px(play.subject, i), play.py(play.subject, i), 1, 0.02), `${play.kind} ${shape.aspect}: subject in view at ${i}`);
      }
      cam.at(play.len, c);
      if (play.mark) assert.ok(inside(c, shape, play.mark.x, play.mark.to, 0), `${play.kind}: the yardage mark's end is in view`);
    }
  }
});

test("All-22 closes in on a long play and keeps its end near the middle", () => {
  const { play } = pinned(PINS.longFilm);
  const shape = SHAPES[0];
  const cam = bakeFilm(play, shape);
  const a = cam.at(0);
  const b = cam.at(play.len);
  const size = (c, i) => T.project(c, shape.aspect, play.px(play.subject, i), play.py(play.subject, i), 0).v - T.project(c, shape.aspect, play.px(play.subject, i), play.py(play.subject, i), 2).v;
  assert.ok(size(b, play.last) > size(a, play.last) * 1.2, "nearer than the opening");
  const area = T.openArea(shape);
  const v = (T.project(b, shape.aspect, play.px(play.subject, play.last), play.py(play.subject, play.last), 1).v - area.top) / (area.bottom - area.top);
  assert.ok(v > 0.25 && v < 0.8, `ends at ${v}`);
});

test("the helmet looks at the target by the release and follows without whipping", () => {
  for (const { play } of PLAYS) {
    for (const shape of [SHAPES[0], SHAPES[3], SHAPES[5]]) {
      const cam = bakeHelmet(play, shape);
      const c = {};
      let was = null;
      let out = 0;
      let n = 0;
      for (let i = 0; i <= play.last; i++) {
        cam.at(i * DT, c);
        assert.ok(finite(c) && c.z > 1 && c.z < 5);
        if (was !== null) assert.ok(Math.abs(T.wrap(c.yaw - was)) / DT < 3.5, `${play.kind}: turns gently`);
        was = c.yaw;
        if (play.thrown && !play.away && play.flight > 6 && i * DT >= play.arrive) {
          n++;
          if (!inside(c, shape, play.px(play.subject, i), play.py(play.subject, i), 1, 0.02)) out++;
        }
      }
      assert.ok(out <= n * 0.05, `${play.kind}: subject out ${out} of ${n}`);
      if (play.thrown && !play.away && play.flight > 8 && !shape.side) {
        cam.at(play.release, c);
        const i = Math.round(play.release * 60);
        const j = play.target >= 0 ? play.target : play.subject;
        // He looks where he throws, with the receiver still in the picture.
        const area = T.openArea(shape);
        const off = (x, y) => Math.abs((T.project(c, shape.aspect, x, y, 1).u - area.left) / (area.right - area.left) - 0.5) * 2;
        assert.ok(off(play.px(j, i), play.py(j, i)) < 0.8 && off(play.land.x, play.land.y) < 0.7, "on the target at the release");
      }
      assert.ok(cam.hide(1, new Set()).has(play.s.qb.id));
    }
  }
});

test("men are kept off the helmet lens and put back after the draw", () => {
  const { s, frames, play } = PLAYS[4];
  const cam = bakeHelmet(play, SHAPES[0]);
  const i = play.last;
  play.all.forEach((p, j) => {
    p.x = frames[i][j * 7];
    p.y = frames[i][j * 7 + 1];
  });
  const before = play.all.map((p) => [p.x, p.y]);
  const c = cam.at(play.len);
  const moved = cam.shift(play.len, s);
  for (const p of play.all) if (p !== s.qb) assert.ok(Math.hypot(p.x - c.x, p.y - c.y) > HELMET_CAM.berth * 0.8);
  restoreShifts(moved);
  assert.deepEqual(play.all.map((p) => [p.x, p.y]), before);
});

test("reduced motion holds the cameras calmer", () => {
  for (const { play } of PLAYS.slice(0, 3)) {
    const travel = (cam) => {
      let d = 0;
      let was = cam.at(0);
      for (let i = 6; i <= play.last; i += 6) {
        const c = cam.at(i * DT);
        d += Math.hypot(c.x - was.x, c.y - was.y, c.z - was.z);
        was = c;
      }
      return d;
    };
    assert.ok(travel(bakeFilm(play, { ...SHAPES[0], calm: true })) <= travel(bakeFilm(play, SHAPES[0])) + 1e-6);
    const h = bakeHelmet(play, { ...SHAPES[0], calm: true });
    for (let i = 0; i <= play.last; i += 5) assert.equal(h.at(i * DT).roll, 0);
  }
});

function rig(P = PLAYS[1], picture = { size: { w: 1280, h: 720 } }) {
  const app = { state: P.s, frames: P.frames, loopReplay: null, replay: null, cut: false };
  const view = Object.assign(createView(), { mode: "sky", snapped: true });
  const room = { under: 0.22, over: 0.08, side: 0 };
  const R = { app, view, room, picture, active: true, calm: false, changes: 0, refreshes: 0, settled: 0 };
  R.cam = connectReplay({ app, view, active: () => R.active, picture: () => R.picture, calm: () => R.calm, room: (size, fresh, out) => Object.assign(out, room), settle: () => R.settled++, changed: () => R.changes++, refresh: () => R.refreshes++ });
  R.start = (i = 0) => (app.loopReplay = { i, paused: false, speed: 1, hold: 0 });
  R.tick = (dt = DT) => {
    assert.equal(R.cam.update(app.state, dt), true);
    const c = {};
    assert.equal(R.cam.aim(c), true);
    return c;
  };
  return R;
}

test("replayAngles offers nothing before it is connected or outside the replay", () => {
  assert.equal(replayAngles.available, false);
  assert.deepEqual(replayAngles.list(), []);
  assert.equal(replayAngles.current, null);
  assert.equal(replayAngles.select("all22"), false);
  assert.equal(replayAngles.next(), null);
  assert.equal(replayAngles.shot, "");
  // Set early, it is kept.
  replayAngles.ownControl = true;
  const R = rig();
  assert.equal(replayAngles.ownControl, true);
  replayAngles.ownControl = false;
  assert.equal(replayAngles.available, false);
  R.active = false;
  assert.equal(R.cam.update(R.app.state, DT), false);
  assert.equal(R.cam.aim({}), false);
});

test("replayAngles switches angles, keeps the moment and tells subscribers", () => {
  const R = rig();
  const heard = [];
  const stop = replayAngles.subscribe((a) => heard.push(a.current));
  R.start(60);
  R.tick();
  assert.equal(replayAngles.available, true);
  assert.deepEqual(replayAngles.list().map((a) => a.id), ["all22", "helmet"]);
  for (const a of replayAngles.list()) assert.ok(a.label && a.title);
  assert.equal(replayAngles.current, "all22");
  assert.equal(R.cam.cycles(), false, "two angles keep the plain switch");
  assert.equal(replayAngles.select("broadcast"), false);
  assert.equal(replayAngles.select("nonsense"), false);
  assert.equal(replayAngles.next(), "helmet");
  assert.equal(R.view.mode, "helmet");
  assert.equal(R.app.loopReplay.i, 60);
  assert.equal(R.changes, 1);
  assert.ok(R.tick().z < 5);
  assert.equal(replayAngles.select("all22"), true);
  assert.equal(R.view.mode, "sky");
  R.tick();
  R.tick();
  R.app.loopReplay = null;
  R.active = false;
  R.cam.update(R.app.state, DT);
  assert.equal(R.view.snapped, true, "view.js starts clean afterwards");
  assert.deepEqual(heard, ["all22", "helmet", "all22", null]);
  stop();
  R.active = true;
  R.start();
  R.tick();
  assert.equal(heard.length, 4);
});

test("a moment is framed the same however it is reached, and holds while paused", () => {
  for (const id of ["all22", "helmet"]) {
    const R = rig(PLAYS[0]);
    R.start(0);
    R.tick();
    replayAngles.select(id);
    const lp = R.app.loopReplay;
    let run;
    for (let i = 1; i <= 150; i++) {
      lp.i = i;
      run = R.tick();
    }
    lp.paused = true;
    for (let i = 0; i < 30; i++) assert.deepEqual(R.tick(), run);
    lp.i = 250;
    R.tick();
    lp.i = 150;
    assert.deepEqual(R.tick(), run);
    lp.i = 20;
    R.tick();
    lp.i = 150;
    assert.deepEqual(R.tick(), run);
    // The loop starting over is a cut.
    lp.paused = false;
    lp.i = R.app.frames.length - 1;
    R.tick();
    R.app.cut = false;
    lp.i = 0;
    R.tick();
    assert.equal(R.app.cut, true);
  }
});

test("the first frame is framed for the bar, and the wait for a grade holds the end", () => {
  const R = rig();
  const held = R.tick();
  assert.equal(R.settled, 1);
  assert.equal(replayAngles.available, false);
  R.start(R.app.frames.length - 1);
  assert.deepEqual(R.tick(), held);
  assert.deepEqual(R.tick(), held);
});

test("the side panel eases the picture over", () => {
  for (const id of ["all22", "helmet"]) {
    const R = rig();
    R.start(100);
    R.app.loopReplay.paused = true;
    R.tick();
    replayAngles.select(id);
    const a = R.tick();
    R.room.side = 0.3;
    const first = R.tick();
    let was = first;
    let steps = 0;
    for (let i = 0; i < 60; i++) {
      const c = R.tick();
      if (Math.abs(c.x - was.x) + Math.abs(c.yaw - was.yaw) > 1e-6) steps++;
      was = c;
    }
    assert.ok(steps > 15, `${id} eases over ${steps} frames`);
    const far = (c) => Math.hypot(c.x - a.x, c.y - a.y, c.z - a.z) + Math.abs(c.yaw - a.yaw) * 20;
    assert.ok(far(was) > 1 && far(first) < far(was) * 0.1);
    R.room.side = 0;
    for (let i = 0; i < 60; i++) was = R.tick();
    assert.deepEqual(was, a);
    R.calm = true;
    R.tick();
    R.room.side = 0.3;
    const now = R.tick();
    assert.deepEqual(R.tick(), now, "no easing under reduced motion");
  }
});

test("the broadcast angle comes and goes with the new renderer", () => {
  const cut = { ready: true, failed: false, work() {}, shotAt: () => "Sideline", at: (t, shape, dt, fresh, out) => Object.assign(out, { x: -10, y: 30 + t, z: 8, yaw: 0, pitch: -0.2, roll: 0, fov: 30, fx: 20, fy: 30, cut: false, shot: "Sideline", hideNearPost: true, lens: { dof: 1 } }) };
  const world = { fpReplay: () => cut };
  const R = rig(PLAYS[1], { size: { w: 1280, h: 720 }, isNew: true, building: false, world: { world } });
  R.start(30);
  R.tick();
  assert.deepEqual(replayAngles.list().map((a) => a.id), ["all22", "broadcast", "helmet"]);
  assert.equal(R.cam.cycles(), true);
  assert.equal(R.cam.nextLabel().id, "broadcast");
  replayAngles.ownControl = true;
  assert.equal(R.cam.cycles(), false);
  assert.equal(R.refreshes, 1);
  replayAngles.ownControl = false;
  assert.equal(replayAngles.next(), "broadcast");
  assert.equal(R.view.mode, "sky");
  assert.equal(R.tick().x, -10);
  assert.equal(replayAngles.shot, "Sideline");
  assert.equal(R.cam.extra.hideNearPost, true);
  assert.deepEqual(R.cam.extra.focus, [20, 30]);
  assert.equal(R.cam.lines, null);
  assert.equal(R.cam.extra.art, null, "the yardage mark stays off the broadcast picture");
  assert.equal(R.cam.extra.coach, true);
  assert.equal(R.cam.extra.bare, true, "and so does the landing ring");
  R.cam.lines = true;
  R.tick();
  assert.ok(!("art" in R.cam.extra) && !("coach" in R.cam.extra) && !("bare" in R.cam.extra), "lines asked for bring it back");
  assert.equal(R.cam.extra.lens, false);
  R.cam.lines = false;
  R.tick();
  assert.deepEqual(R.cam.extra.lens, { dof: 1 });
  // A new loop opens on All-22.
  R.start(0);
  assert.equal(replayAngles.current, "all22");
  replayAngles.select("broadcast");
  R.tick();
  R.picture.isNew = false;
  assert.ok(R.tick().z > 8);
  assert.equal(replayAngles.current, "all22");
  assert.equal(replayAngles.shot, "");
  assert.equal(replayAngles.list().length, 2);
  assert.ok(!("art" in R.cam.extra), "All-22 keeps the yardage mark");
});

test("the page connects the angles and offers none on the teach tape", () => {
  const main = fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8");
  assert.match(main, /window\.fpReplayAngles = replayAngles;/);
  assert.match(main, /if \(!replayCam\.update\(s, [^)]*\) && !app\.sitSnap && !app\.sideline\) updateView\(/);
  const R = rig();
  R.app.replay = {};
  R.cam.update(R.app.state, DT);
  assert.equal(replayAngles.available, false);
  assert.equal(R.cam.glides, false);
});

test("a play watched from the live film camera glides into the held end spot", () => {
  const P = PLAYS[1];
  const enter = (move = 8, more = {}) => {
    const R = rig(P);
    const end = bakeFilm(P.play, { aspect: 16 / 9, ...R.room, calm: false }).at(P.play.len);
    const live = { ...end, y: end.y - move, z: end.z + 4, fov: 42 };
    Object.assign(R.view, live, { snapped: false });
    R.active = false;
    R.cam.update(P.s, DT);
    R.active = true;
    R.view.snapped = true;
    Object.assign(R.start(P.play.last), { hold: 1.1 }, more);
    return { R, end, live };
  };
  const near = (a, b) => KEYS.every((k) => Math.abs(a[k] - b[k]) < 1e-6);
  const { R, end, live } = enter();
  let was = R.tick();
  assert.ok(near(was, live), "starts where the live camera was");
  assert.ok(R.app.loopReplay.hold >= 1.1 && R.app.loopReplay.hold < 1.7);
  for (let i = 0; i < 80; i++) {
    const c = R.tick();
    assert.ok(Math.hypot(c.x - was.x, c.y - was.y, c.z - was.z) < 0.6);
    was = c;
  }
  assert.ok(near(was, end), "and arrives within the hold");
  const far = enter(60);
  assert.ok(near(far.R.tick(), far.end), "a far move is cut");
  const held = enter();
  held.R.tick();
  let mid = held.R.tick();
  for (let i = 0; i < 10; i++) mid = { ...held.R.tick() };
  held.R.app.loopReplay.paused = true;
  for (let i = 0; i < 80; i++) was = held.R.tick();
  assert.ok(near(was, mid) && !near(was, held.end), "pausing holds the camera where it is");
  held.R.app.loopReplay.hold = 0;
  assert.ok(near(held.R.tick(), held.end), "and a scrub from there lands it");
  const scrubbed = enter();
  scrubbed.R.tick();
  scrubbed.R.app.loopReplay.hold = 0;
  assert.ok(near(scrubbed.R.tick(), scrubbed.end), "a scrub to the same moment ends it");
  const again = enter(8, { i: 0, hold: 0 });
  assert.ok(near(again.R.tick(), bakeFilm(P.play, { aspect: 16 / 9, ...again.R.room, calm: false }).at(0)), "a restart at the snap is cut");
});

test("the glide says so from its first frame, so the players carry on through the hold", () => {
  const P = PLAYS[1];
  // Wired as main.js wires the two.
  const open = ({ move = 8, wait = false, calm = false, picture } = {}) => {
    const R = rig(P, picture);
    const end = bakeFilm(P.play, { aspect: 16 / 9, ...R.room, calm: false }).at(P.play.len);
    const carry = createCarryOn();
    const frame = () => {
      R.cam.update(P.s, DT);
      assert.equal(glidesIn(R.view), R.cam.glides);
      carry.frame(P.s, R.app, R.view.mode === "sky" && !R.cam.casting, R.cam.glides);
      return carry.holds(P.s);
    };
    const hold = () => Object.assign(R.start(P.play.last), { hold: 1.1 });
    Object.assign(R.view, { ...end, y: end.y - move, z: end.z + 4, fov: 42, snapped: false });
    R.active = false;
    R.calm = calm;
    R.app.postPlay = { state: P.s };
    frame();
    assert.equal(R.cam.glides, false);
    R.app.postPlay = null;
    R.active = true;
    R.view.snapped = true;
    if (wait) R.app.gradeWait = { state: P.s };
    else hold();
    return { R, end, carry, frame, hold };
  };

  const { R, end, carry, frame } = open();
  assert.equal(frame(), true);
  assert.equal(R.cam.glides, true, "true on the first frame");
  assert.equal(carry.cut(true), false);
  assert.equal(R.cam.extra.lens, false);
  let was = [...R.cam.extra.focus];
  assert.ok(Math.hypot(was[0] - P.s.ball.x, was[1] - P.s.ball.y) < 1e-6, "shadows stay centred where the live camera had them");
  const whole = Math.hypot(end.fx - was[0], end.fy - was[1]);
  R.app.loopReplay.paused = true;
  for (let i = 0; i < 20; i++) {
    assert.equal(frame(), true, "paused, the players carry on");
    assert.deepEqual([...R.cam.extra.focus], was, "and the shadows stay put");
  }
  R.app.loopReplay.paused = false;
  let n = 0;
  while (R.cam.glides && n++ < 200) {
    assert.equal(frame(), true, "the players carry on");
    const f = [...R.cam.extra.focus];
    assert.ok(Math.hypot(f[0] - was[0], f[1] - was[1]) <= whole * 0.1 + 1e-9);
    was = f;
  }
  assert.ok(n > 40 && n < 90, `glide of ${n} frames`);
  assert.ok(Math.hypot(was[0] - end.fx, was[1] - end.fy) < 1e-6);
  assert.equal(frame(), true, "the hold outlasts the glide");
  Object.assign(R.app.loopReplay, { i: 0, hold: 0, paused: false });
  assert.equal(frame(), false);
  assert.equal(carry.cut(false), true);

  for (const o of [{ move: 60 }, { calm: true }]) {
    const c = open(o);
    assert.equal(c.frame(), false);
    assert.equal(c.R.cam.glides, false);
  }

  const w = open({ wait: true });
  assert.equal(w.frame(), true, "through a wait for the grade");
  w.R.app.gradeWait = null;
  w.hold();
  assert.equal(w.frame(), true);
  assert.equal(w.R.cam.glides, true);
  w.R.cam.leave();
  assert.equal(w.R.cam.glides, false);
  assert.equal(glidesIn(w.R.view), false, "leaving clears it");

  // Broadcast chosen before its edit is ready: the cut takes the camera too.
  let worked = 0;
  const cut = { ready: false, failed: false, work() { worked++; }, shotAt: () => "", at: () => ({}) };
  const b = open({ picture: { size: { w: 1280, h: 720 }, isNew: true, building: false, world: { world: { fpReplay: () => cut } } } });
  assert.equal(b.frame(), true);
  b.frame();
  assert.equal(worked, 0, "the edit is not built ahead during the glide");
  b.carry.cut(true);
  replayAngles.select("broadcast");
  assert.equal(b.R.cam.casting, true);
  assert.equal(b.frame(), false);
  assert.equal(worked, 1, "choosing it starts the build at once");
  assert.equal(b.R.cam.glides, false);
  assert.equal(b.carry.cut(false), true);
  worked = 0;
  const g = open({ picture: { size: { w: 1280, h: 720 }, isNew: true, building: false, world: { world: { fpReplay: () => cut } } } });
  g.frame();
  for (let i = 0; i < 200 && g.R.cam.glides; i++) g.frame();
  assert.equal(worked, 1, "once the glide lands the edit is built ahead");

  const main = fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8");
  assert.match(main, /carryOn\.frame\(s, app, [^,]*!replayCam\.casting[^,]*, replayCam\.on \? replayCam\.glides : glidesIn\(view\)\);/);
});

test("a play the replay cameras cannot film is left to view.js", () => {
  const cut = { ready: true, failed: false, work() {}, shotAt: () => "", at: () => { throw new Error("broken"); } };
  const R = rig(PLAYS[1], { size: { w: 1280, h: 720 }, isNew: true, building: false, world: { world: { fpReplay: () => cut } } });
  R.start(30);
  R.tick();
  replayAngles.select("broadcast");
  R.app.cut = false;
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.equal(R.cam.update(R.app.state, DT), false);
  } finally {
    console.warn = warn;
  }
  assert.ok(R.view.snapped && R.app.cut);
  assert.equal(R.cam.on, false);
  assert.equal(replayAngles.available, false);
  assert.equal(R.cam.update(R.app.state, DT), false);
  assert.ok(Number.isFinite(R.view.x));
});
