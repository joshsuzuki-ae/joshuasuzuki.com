// First person's camera feel (qb/fp/js/camera/feel.js, through ctx.polish).
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createGame, startSnap, nextScenario } from "../qb/js/sim/game.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { command, createSnap, step } from "../qb/js/sim/engine.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { unpack } from "../qb/js/app/first-snaps.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import * as v from "../qb/fp/js/view.js";
import * as feel from "../qb/fp/js/camera/feel.js";
import * as side from "../qb/fp/js/camera/sideline.js";
import { createCarryOn, glidesIn } from "../qb/fp/js/camera/carry-on.js";
import { createClearance } from "../qb/gfx/camera/clearance.js";
import { chainSpots, CHAINS } from "../qb/js/gameday/sideline.js";

const DT = 1 / 60;
const DOWNFIELD = Math.PI / 2;

const reads = new WeakMap();
function snap(dateKey = "2026-12-29", playbook = "reid") {
  const day = JSON.parse(fs.readFileSync(new URL(`./fixtures/first-snaps/${dateKey}.json`, import.meta.url), "utf8"));
  const prebuilt = unpack(day.books[playbook]);
  const game = createGame("daily", KNOBS, { dateKey, playbook, prebuilt, snapOptions: { ...SNAP_OPTIONS, playerEyes: true } });
  const s = startSnap(game, nextScenario(game));
  reads.set(s, prebuilt.scenarios[0].analysis.reads.filter((r) => /^o_/.test(r.id) && Number.isFinite(r.idealT)));
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    command(s, { type: "hut" });
    step(s);
  }
  assert.equal(s.phase, "live");
  return s;
}
const context = (more = {}) => ({ eye: [0, 0, 1.8], qbX: 0, qbY: 0, look: { yaw: 0, pitch: 0 }, mouseLook: true, ball: [0, 0, 0], deadFor: 0, calm: false, glide: true, lead: 0, softLook: false, aspect: 16 / 9, frame: true, polish: true, ...more });
function see(ctx, s) {
  ctx.eye = [s.qb.x, s.qb.y, 1.8];
  ctx.qbX = s.qb.x;
  ctx.qbY = s.qb.y;
  ctx.ball = [s.ball.x ?? s.qb.x, s.ball.y ?? s.qb.y, s.ball.z ?? 1.5];
  return ctx;
}
const finite = (c) => ["x", "y", "z", "yaw", "pitch", "roll", "fov"].every((k) => Number.isFinite(c[k]));

// Plays a snap out with one or more cameras watching.
function play(s, cams, { throwType = "bullet", after = 70, each = () => {}, drift = 0 } = {}) {
  let dead = 0, thrown = false;
  const read = [...reads.get(s)].sort((a, b) => (b.air || 0) - (a.air || 0))[0];
  for (let i = 0; i < 1500 && dead < after; i++) {
    if (!thrown && s.phase === "live" && s.t >= read.idealT) {
      thrown = true;
      command(s, { type: "throw", id: read.id, throwType });
    }
    if (s.phase === "dead") dead++;
    else step(s);
    for (const c of cams) {
      see(c.ctx, s);
      c.ctx.eye[0] += drift * i;
      c.ctx.deadFor = dead * DT;
      v.updateView(c.view, s, c.ctx, DT);
      v.cameraOf(c.view, i * DT, c.cam, c.ctx.aspect);
      assert.ok(finite(c.cam), `camera is finite in ${s.phase}`);
    }
    each(s, i);
  }
}
const camera = (mode = "helmet", more = {}) => ({ view: Object.assign(v.createView(), { mode }), ctx: context(more), cam: {} });

// Where a point falls in the picture, -1..1 each way.
function onScreen(c, aspect, x, y, z) {
  const dx = x - c.x, dy = y - c.y, dz = z - c.z;
  const cy = Math.cos(c.yaw), sy = Math.sin(c.yaw), cp = Math.cos(c.pitch), sp = Math.sin(c.pitch);
  const f = (dx * cy + dy * sy) * cp + dz * sp;
  const r = dx * sy - dy * cy;
  const u = -(dx * cy + dy * sy) * sp + dz * cp;
  const t = Math.tan((c.fov * Math.PI) / 360);
  return { x: r / f / (t * aspect), y: u / f / t, f };
}

test("a planned move leaves at the speed it had and arrives at rest", () => {
  const k = feel.createTrack(0);
  feel.trackPlan(k, 1, 0, 0.6);
  let was = 0, rate = 0, kick = 0;
  for (let i = 0; i < 18; i++) {
    const x = feel.trackTo(k, 1, 0, 10, DT);
    kick = Math.max(kick, Math.abs((x - was) / DT - rate));
    rate = (x - was) / DT;
    was = x;
  }
  let goal = 1.4;
  feel.trackPlan(k, goal, 0.5, 0.6);
  for (let i = 0; i < 90; i++) {
    const x = feel.trackTo(k, goal, 0.5, 10, DT);
    kick = Math.max(kick, Math.abs((x - was) / DT - rate));
    rate = (x - was) / DT;
    was = x;
    goal += 0.5 * DT;
  }
  assert.ok(kick < 0.8, `no kick (${kick})`);
  assert.ok(Math.abs(k.x - (goal - 0.5 * DT)) < 1e-3, "a steady goal is not left behind");
});

test("while he can aim the view is untouched and the drawn camera never turns sideways", () => {
  for (const mode of ["helmet", "sky"]) {
    const s = snap();
    const a = camera(mode, { polish: false }), b = camera(mode);
    let weight = 0;
    for (let i = 0; i < 150 && s.phase === "live"; i++) {
      if (i === 60) command(s, { type: "move", x: 1, y: 0, manual: true });
      step(s);
      for (const c of [a, b]) {
        see(c.ctx, s);
        c.ctx.look.yaw = 0.4 * Math.sin(i / 20);
        v.cameraOf(v.updateView(c.view, s, c.ctx, DT), i * DT, c.cam, c.ctx.aspect);
      }
      assert.deepEqual([b.view.x, b.view.y, b.view.z, b.view.yaw, b.view.pitch], [a.view.x, a.view.y, a.view.z, a.view.yaw, a.view.pitch]);
      assert.equal(b.cam.yaw, a.cam.yaw);
      assert.equal(b.cam.fov, a.cam.fov);
      assert.ok(Math.abs(b.cam.z - b.view.z) < 0.2 && Math.abs(b.cam.roll) < 0.02 && Math.abs(b.cam.pitch - a.cam.pitch) < 0.012);
      weight = Math.max(weight, Math.abs(b.cam.roll));
    }
    if (mode === "helmet") assert.ok(weight > 0.002, "his steps carry some weight");
    else assert.equal(weight, 0);
  }
});

test("after the throw the helmet camera keeps the ball and the catch in view", () => {
  for (const [date, book, throwType] of [["2026-12-29", "mccarthy", "lob"], ["2026-12-30", "johnson", "bullet"], ["2027-01-02", "shanahan", "lob"]]) {
    const s = snap(date, book);
    const c = camera();
    let air = 0, out = 0, was = null, jump = 0;
    play(s, [c], {
      throwType,
      each(st) {
        if (st.phase === "air" && st.t - st.throwInfo.t > 0.35) {
          air++;
          const b = onScreen(c.cam, c.ctx.aspect, st.ball.x, st.ball.y, st.ball.z);
          const t = onScreen(c.cam, c.ctx.aspect, st.ball.target.x, st.ball.target.y, 1.2);
          if (Math.abs(b.y) > 1 || Math.abs(b.x) > 1) out++;
          assert.ok(t.f > 0 && Math.abs(t.x) < 0.9 && Math.abs(t.y) < 0.95, "the catch point is in view");
          assert.ok(onScreen(c.cam, c.ctx.aspect, st.ball.target.x, st.ball.target.y, 0.2).y > -0.62, "above the facemask's bar");
        }
        if (was && st.phase !== "live") jump = Math.max(jump, Math.abs(c.cam.fov - was.fov) / DT);
        was = { ...c.cam };
      },
    });
    assert.ok(air > 0, "the ball was thrown");
    assert.ok(out / air < 0.15, `ball out of view ${out}/${air}`);
    assert.ok(jump < 40, `the lens moves gently (${jump} deg/s)`);
  }
});

test("a throw outside the picture comes into view well before the catch", () => {
  const s = snap();
  // Well away from him: a man right beside him is watched upfield.
  const read = [...reads.get(s)].sort((a, b) => (b.air || 0) - (a.air || 0))[0];
  for (let i = 0; i < 400 && s.phase === "live"; i++) {
    if (i === 90) command(s, { type: "throw", id: read.id });
    step(s);
  }
  assert.equal(s.phase, "air");
  const aspect = 390 / 844;
  const half = Math.atan(Math.tan((v.lensFor(66, aspect) * Math.PI) / 360) * aspect);
  const to = Math.atan2(s.ball.target.y - s.qb.y, s.ball.target.x - s.qb.x);
  const c = camera("helmet", { aspect });
  c.ctx.look.yaw = to - 1.1 - DOWNFIELD;
  v.updateView(c.view, { ...s, phase: "live" }, see(c.ctx, s), DT);
  const thrown = { ...s, ball: { ...s.ball, T: 0.5 } };
  let seen = Infinity;
  for (let i = 1; i <= 60; i++) {
    v.updateView(c.view, thrown, c.ctx, DT);
    if (seen === Infinity && Math.abs(v.angleDiff(c.view.yaw, to)) < half) seen = i * DT;
  }
  assert.ok(seen <= 0.35, `in view after ${seen} s`);
});

test("the view rises over men in the way, within its limit, and not with the rise off", () => {
  const man = (id, x, y) => ({ id, x, y, vx: 0, vy: 0 });
  const qb = man("qb", 20, 10);
  const s = { qb, offense: [qb, man("a", 20, 25)], defense: [] };
  assert.ok(feel.clearHeight(s, 20, 10, 1.8, 20, 40, null) > 2.2);
  assert.equal(feel.clearHeight(s, 20, 10, 1.8, 30, 40, null), 1.8);
  assert.equal(feel.clearHeight(s, 20, 10, 1.8, 20, 40, "a"), 1.8);
  assert.equal(feel.overLimit(5), 0);
  assert.ok(feel.overLimit(60) <= feel.OVER.most);
  const top = () => {
    let most = 0;
    const c = camera();
    play(snap(), [c], { each: () => (most = Math.max(most, c.view.z - 1.8)) });
    return most;
  };
  assert.ok(top() <= feel.OVER.most + 0.05);
  v.RISE.on = false;
  try {
    assert.ok(top() < 1e-6);
  } finally {
    v.RISE.on = true;
  }
});

test("the film camera follows the play in and keeps the ball in view", () => {
  for (const aspect of [16 / 9, 390 / 844, 844 / 390]) {
    const s = snap();
    const c = camera("sky", { aspect });
    let first = null, tight = Infinity;
    play(s, [c], {
      each(st) {
        if (st.phase === "live") first = { ...c.cam };
        if (st.phase === "air" || st.phase === "yac") {
          tight = Math.min(tight, c.cam.fov);
          const who = st.phase === "air" ? st.ball.target : st.byId[st.carrier];
          const p = onScreen(c.cam, aspect, who.x, who.y, 1);
          assert.ok(Math.abs(p.x) < 1 && Math.abs(p.y) < 1, `${aspect}: subject in view`);
        }
      },
    });
    assert.ok(tight < first.fov * 0.97, "it comes in");
  }
});

test("switching, pausing and reduced motion stay sound", () => {
  const s = snap();
  const c = camera(), calm = camera("helmet", { calm: true });
  play(s, [c, calm], {
    each(st, i) {
      assert.equal(calm.cam.roll, 0);
      assert.ok(Math.abs(calm.cam.z - calm.view.z) < 0.16);
      if (i === 50 || i === 130 || i === 150) {
        c.view.mode = c.view.mode === "helmet" ? "sky" : "helmet";
        c.view.snapped = true;
        v.updateView(c.view, st, c.ctx, DT);
        assert.equal(c.view.z > 10, c.view.mode === "sky");
      }
      if (i === 140) {
        const was = { ...v.cameraOf(c.view, 0, {}, 16 / 9) };
        v.updateView(c.view, st, c.ctx, 0);
        assert.deepEqual(v.cameraOf(c.view, 0, {}, 16 / 9), was, "a held frame holds");
      }
    },
  });
  // Without ctx.polish nothing of it is left on the camera.
  c.ctx.polish = false;
  c.view.snapped = true;
  v.updateView(c.view, s, c.ctx, 0);
  const out = v.cameraOf(c.view, 0, {}, 16 / 9);
  assert.equal(out.z, c.view.z + c.view.over);
});

test("the page asks for it, and leaves replays to their own cameras", () => {
  const main = fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8");
  assert.match(main, /viewCtx\.polish = true;/);
  assert.match(main, /viewCtx\.taped = isReplaying;/);
  const s = snap();
  const a = camera("sky", { polish: false }), b = camera("sky", { taped: true });
  play(s, [a, b], { each: () => assert.deepEqual([b.view.x, b.view.y, b.view.fov], [a.view.x, a.view.y, a.view.fov]) });
});

test("a handoff is followed without a whip, from a modest height", () => {
  const s = createSnap({ seed: 7, knobs: KNOBS, auto: false, ballX: 26.67, dir: 1, formation: "iPro", concept: "zoneRun", runType: "wideZone", kill: "stick", coverage: "cover3", los: 40, down: 1, togo: 10, ...SNAP_OPTIONS, playerEyes: true });
  command(s, { type: "set" });
  const c = camera();
  let film = null, was = null, turn = 0, seen = 0;
  for (let i = 0; i < 700 && !(film && film.done); i++) {
    if (i === 10) command(s, { type: "snap" });
    if (film) film.step(DT);
    else step(s, DT);
    if (!film && s.phase === "dead") film = createRunFilm(s);
    v.cameraOf(v.updateView(c.view, s, see(c.ctx, s), DT), i * DT, c.cam, c.ctx.aspect);
    if (film) {
      assert.ok(c.view.z > 1.8 - 0.02 && c.view.z < 1.8 + 1.05);
      if (was !== null) turn = Math.max(turn, Math.abs(v.angleDiff(was, c.cam.yaw)) / DT);
      was = c.cam.yaw;
      const rb = s.byId[s.carrier];
      if (film.t > 0.7 && Math.abs(onScreen(c.cam, c.ctx.aspect, rb.x, rb.y, 1.1).x) < 0.6) seen++;
    }
  }
  assert.ok(film && seen > 10, `the back is watched (${seen})`);
  assert.ok(turn < 3, `turns at ${turn} rad/s`);
});

test("cut in before his eyes are known, the view takes them at once; a blocked carrier is lifted over", () => {
  const s = snap();
  const read = reads.get(s)[0];
  for (let i = 0; i < 400 && s.phase === "live"; i++) {
    if (s.t >= read.idealT) command(s, { type: "throw", id: read.id, throwType: "bullet" });
    step(s);
  }
  assert.equal(s.phase, "air");
  const c = camera();
  see(c.ctx, s).eye = null;
  v.updateView(c.view, s, c.ctx, DT);
  c.ctx.eye = [s.qb.x + 0.1, s.qb.y + 0.3, 1.75];
  v.updateView(c.view, s, c.ctx, DT);
  assert.ok(Math.hypot(c.view.x - c.ctx.eye[0], c.view.y - c.ctx.eye[1]) < 0.01);
  for (let i = 0; i < 900 && s.phase !== "dead"; i++) step(s);
  const rest = camera(), up = camera("helmet", { lift: 0.6 });
  v.RISE.on = false;
  try {
    for (const k of [rest, up]) v.updateView(k.view, s, see(k.ctx, s), DT);
    assert.ok(up.view.z > rest.view.z + 0.5);
  } finally {
    v.RISE.on = true;
  }
});

test("the rise on a deep throw sets off gently, from about his eyes", () => {
  const s = snap("2026-12-31", "reid");
  const c = camera();
  let early = 0, off = 0, top = 0;
  play(s, [c], {
    after: 5,
    drift: 0.03,
    each(st) {
      if (st.phase !== "air") return;
      off = Math.max(off, Math.hypot(c.view.x - c.ctx.eye[0], c.view.y - c.ctx.eye[1]));
      if (st.t - st.throwInfo.t < 0.25) early = Math.max(early, c.view.z - 1.8);
      top = Math.max(top, c.view.z - 1.8);
    },
  });
  assert.ok(early > 0 && early < 0.15, `up ${early} yd a quarter second after the release`);
  assert.ok(top > 0.5, `rises ${top} by the catch`);
  assert.ok(off <= 0.56, `the camera stays within a lean of his eyes, also while they move (${off})`);
});

test("the film camera pulls up at the whistle and draws back into a replay held on that moment", () => {
  const k = feel.createTrack(0);
  k.v = k.gv = 6;
  const stop = feel.trackStop(k, -2, 0.9, 0.5);
  let was = 0;
  for (let i = 0; i < 80; i++) {
    const x = feel.trackTo(k, stop, 0, 4.6, DT);
    assert.ok(x >= was - 1e-6, "no turning back");
    was = x;
  }
  assert.ok(Math.abs(was - stop) < 1e-6);

  const s = snap("2026-12-31", "reid");
  const c = camera("sky");
  play(s, [c]);
  assert.equal(s.phase, "dead");
  const live = { ...c.view };
  const pose = (v) => [v.x, v.y, v.z, v.pitch, v.fov];
  const tape = (t, phase) => v.replayViewState(s, { t, phase });
  const own = camera("sky", { polish: false, under: 0.2 });
  v.updateView(own.view, tape(s.t, "dead"), own.ctx, DT);
  assert.ok(Math.abs(own.view.fov - live.fov) > 2, "the live camera had come in");

  Object.assign(c.ctx, { taped: true, under: 0.2, deadFor: 0 });
  c.view.snapped = true;
  v.updateView(c.view, tape(s.t, "dead"), c.ctx, DT);
  pose(c.view).forEach((x, i) => assert.ok(Math.abs(x - pose(live)[i]) < 1e-9, "no jump on the first frame"));
  assert.ok(glidesIn(c.view));
  const held = pose(c.view);
  v.updateView(c.view, tape(s.t, "dead"), c.ctx, 0);
  assert.deepEqual(pose(c.view), held, "a paused frame holds");
  for (let i = 0; i < 120; i++) {
    v.updateView(c.view, tape(s.t, "dead"), c.ctx, DT);
    v.updateView(own.view, tape(s.t, "dead"), own.ctx, DT);
  }
  assert.deepEqual(pose(c.view), pose(own.view), "then the replay's own framing");
  assert.ok(!glidesIn(c.view));
  assert.ok(feel.HAND.most < 1.1, "landed before the hold ends");

  // A replay that opens at the snap cuts there.
  const d = camera("sky");
  const s2 = snap("2026-12-31", "reid");
  play(s2, [d], { after: 20 });
  Object.assign(d.ctx, { taped: true, under: 0.2, deadFor: 0 });
  d.view.snapped = true;
  const start = v.replayViewState(s2, { t: DT, phase: "live" });
  v.updateView(d.view, start, d.ctx, DT);
  own.view.snapped = true;
  v.updateView(own.view, start, own.ctx, DT);
  assert.deepEqual(pose(d.view), pose(own.view));
  assert.ok(!glidesIn(d.view));
});

test("while the camera glides into the replay the players carry on, until the tape moves", () => {
  const s = { phase: "dead" };
  const frames = [0, 1, 2, 3];
  const held = () => ({ i: 3, hold: 1.1, paused: false });
  // One play's end: watched live, then handed to the replay.
  const open = ({ sky = true, glides = true, loopReplay = held(), gradeWait = null } = {}) => {
    const c = createCarryOn();
    const app = { postPlay: { state: s }, loopReplay: null, gradeWait: null, frames, replay: null };
    const frame = (cam = true, g = false) => c.frame(s, app, cam, g);
    frame(sky);
    assert.ok(!c.holds(s));
    Object.assign(app, { postPlay: null, loopReplay, gradeWait });
    frame(true, glides);
    return { c, app, frame };
  };

  let { c, app, frame } = open();
  assert.ok(c.holds(s));
  assert.equal(c.cut(true), false, "no cut for the world");
  frame();
  assert.equal(c.cut(false), false);
  assert.equal(c.clock(100), 100);
  app.loopReplay.paused = true;
  frame();
  assert.ok(c.holds(s), "pausing keeps them where they are");
  assert.equal(c.clock(900), 100, "and stops their clock");
  Object.assign(app.loopReplay, { i: 0, hold: 0, paused: false });
  frame();
  assert.equal(c.clock(950), 950);
  assert.ok(!c.holds(s));
  assert.equal(c.cut(false), true, "the tape takes over with a cut");
  Object.assign(app.loopReplay, { i: 3, hold: 0.55 });
  frame(true, true);
  assert.ok(!c.holds(s), "later holds are the tape's");
  assert.equal(c.cut(false), false);

  // Scrubbing, another camera, the teach tape.
  ({ c, app, frame } = open());
  c.cut(true);
  app.loopReplay.hold = 0;
  frame();
  assert.ok(!c.holds(s) && c.cut(false));
  ({ c, app, frame } = open());
  frame(false);
  assert.ok(!c.holds(s) && c.cut(true), "a switch before the first drawn frame still cuts");
  ({ c, app, frame } = open());
  Object.assign(app, { loopReplay: null, replay: {} });
  frame();
  assert.ok(!c.holds(s) && c.cut(false));
  ({ c, app, frame } = open());
  c.cut(true);
  const next = { phase: "presnap" };
  c.frame(next, { ...app, loopReplay: null }, true, false);
  assert.ok(!c.holds(s) && !c.holds(next));
  assert.equal(c.cut(true), true, "the next snap keeps its own cut");

  // Waiting on the grade first.
  ({ c, app, frame } = open({ loopReplay: null, gradeWait: { state: s } }));
  assert.ok(c.holds(s) && !c.cut(true));
  Object.assign(app, { gradeWait: null, loopReplay: held() });
  frame();
  assert.ok(c.holds(s));
  ({ c, app, frame } = open({ loopReplay: null, gradeWait: { state: s } }));
  Object.assign(app, { gradeWait: null, loopReplay: { i: 0, hold: 0 } });
  frame();
  assert.ok(!c.holds(s) && c.cut(false));

  // From the helmet, on a camera cut, or opening at the snap: as before.
  for (const o of [{ sky: false }, { glides: false }, { loopReplay: { i: 0, hold: 0 } }]) {
    ({ c } = open(o));
    assert.ok(!c.holds(s));
    assert.equal(c.cut(true), true);
  }

  const main = fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8");
  assert.match(main, /carryOn\.frame\(s, app,/);
  assert.match(main, /app\.cut = carryOn\.cut\(app\.cut\);/);
  assert.match(main, /draw\(on \? s : ds, carryOn\.clock\(now\),/);
  assert.match(main, /!carryOn\.holds\(s\) \? app\.game\.sitGame\.series/);
});

test("brought down on a scramble, the view takes the hit and has nearly settled by the cut", () => {
  const s = snap("2026-12-27", "shanahan");
  const c = camera();
  let moved = false;
  for (let i = 0; i < 1200 && s.phase !== "dead"; i++) {
    if (!moved && s.t > 1.2) {
      moved = true;
      command(s, { type: "move", x: 0.3, y: 1, manual: true });
    }
    v.updateView(c.view, s, see(c.ctx, s), DT);
    step(s);
  }
  assert.equal(s.result.kind, "scramble");
  assert.ok(s.result.by);
  const from = { ...c.view };
  const n = Math.round(v.postPlayTiming(s).replay / DT);
  let was = { ...c.view }, peak = 0, last = 0;
  for (let i = 1; i <= n; i++) {
    c.ctx.deadFor = i * DT;
    c.ctx.eye = [s.qb.x, s.qb.y, 1.8 - 1.2 * (i / n)];
    c.ctx.head = [1, 0.3, -0.6];
    v.updateView(c.view, s, c.ctx, DT);
    assert.ok(finite(c.view));
    last = Math.hypot(c.view.yaw - was.yaw, c.view.pitch - was.pitch) / DT;
    peak = Math.max(peak, last);
    was = { ...c.view };
  }
  // The fall began at contact, so it is measured from the level view.
  assert.ok(Math.abs(c.view.roll) > 0.1, "the hit shows");
  assert.ok(Math.abs(c.view.pitch) < 0.25, "ends near level");
  assert.ok(Math.abs(c.view.yaw - from.yaw) < feel.FALL.turn + 0.05);
  assert.ok(peak < 3 && last < 0.4, `turn peaks at ${peak} and ends at ${last} rad/s`);
  assert.ok(c.view.z < 1.2, "goes down with him");
  v.updateView(c.view, s, c.ctx, 0);
  assert.deepEqual([c.view.yaw, c.view.pitch, c.view.roll], [was.yaw, was.pitch, was.roll]);
});

const BOARDS = [{ at: [26.67, 161.35, 42.73], w: 38, h: 19 }, { at: [26.67, 160, 38], w: 40, h: 20, facing: [0, -1, 0] }];
const SIZES = [[1920, 1080], [1280, 720], [1366, 650], [390, 844], [844, 390]];

test("the sideline view seats the far screen above the banner and over the field", () => {
  for (const board of [...BOARDS, null]) {
    for (const [w, h] of SIZES) {
      for (const road of [false, true]) {
        for (const los of [3, 30, 60, 95]) {
          const world = board && { board, staging: { clear: null } };
          const cam = side.createSidelineDrift().aim(v.sidelineCamera(road, los, {}, 10), {}, DT, { aspect: w / h, height: h, world });
          const b = side.boardBox(cam, w / h, board || side.STANDARD_BOARD);
          const at = `${w}x${h} from ${los}`;
          assert.ok(finite(cam), at);
          assert.ok(b.top > 0.09 && b.bottom < 0.42, `${at}: screen between ${b.top} and ${b.bottom}`);
          assert.ok(b.left > 0.04 && b.right < 0.96, `${at}: whole screen across`);
          assert.ok(side.seatOf(cam, w / h, 26.67, 110, 0).y < 0.85, `${at}: turf in view`);
        }
      }
    }
  }
  // Where the standard stadium's own framing already does that, it stays.
  const was = v.sidelineCamera(false, 40, {}, 10);
  const is = side.createSidelineDrift().aim({ ...was }, {}, 0, { aspect: 16 / 9, height: 720 });
  assert.deepEqual(is, was);
});

test("the sideline view drifts slowly, holds the screen nearly still and keeps clear", () => {
  const board = BOARDS[1];
  const spot = { ...v.sidelineCamera(false, 40, {}, 10), x: -1.4 };
  const aspect = 16 / 9;
  const run = (world, calm = false) => {
    const d = side.createSidelineDrift();
    const key = {};
    let first = null, was = null, fast = 0, wander = 0, far = 0;
    for (let i = 0; i < 60 * 40; i++) {
      const cam = d.aim({ ...spot }, key, DT, { aspect, height: 720, now: i * DT, calm, world });
      const b = side.boardBox(cam, aspect, board);
      first ||= b;
      wander = Math.max(wander, Math.abs(b.bottom - first.bottom), Math.abs(b.left - first.left) * aspect);
      far = Math.max(far, Math.hypot(cam.x - spot.x, cam.y - spot.y));
      if (was) fast = Math.max(fast, Math.hypot(cam.x - was.x, cam.y - was.y) / DT);
      was = cam;
    }
    return { d, key, was, fast, wander, far };
  };
  const r = run({ board, staging: { clear: null } });
  assert.ok(r.far > 2 && r.fast < 2, `drifts ${r.far} yd at up to ${r.fast} yd/s`);
  assert.ok(r.wander < 0.03, `the screen wanders ${r.wander}`);
  assert.equal(run({ board, staging: { clear: null } }, true).far, 0);
  // Screens that flicker in motion are held still.
  assert.equal(run({ board: BOARDS[0], staging: { clear: null } }).far, 0);
  assert.ok(run({ board: BOARDS[0], staging: { clear: null }, parts: { stadium: { board: {} } } }).far > 2);
  const blocked = createClearance([{ x: r.was.x, y: r.was.y, r: 0.5, h: 2 }]);
  const around = run({ board, staging: { clear: blocked } });
  assert.ok(Math.hypot(around.was.x - r.was.x, around.was.y - r.was.y) > 2, "goes another way round what stands there");
  const boxed = createClearance(Array.from({ length: 12 }, (_, i) => ({ x: spot.x + 2 * Math.cos(i / 2), y: spot.y + 2 * Math.sin(i / 2), r: 0.5, h: 2 })));
  assert.equal(run({ board, staging: { clear: boxed } }).far, 0);
  // The next card from the same spot carries on; a later visit starts over.
  const world = { board, staging: { clear: null } };
  const t = r.d.time;
  r.d.aim({ ...spot }, {}, DT, { aspect, height: 720, now: 40, world });
  assert.ok(r.d.time > t);
  r.d.aim({ ...spot }, {}, DT, { aspect, height: 720, now: 90, world });
  assert.ok(r.d.time < 0.1);
  const main = fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8");
  assert.match(main, /sidelineDrift\.frame\(cam, app\.sideline, dt, now, picture, reduceMotion\.matches, ser \|\| s\);\s*picture\.aim\(cam\);/);
});

test("the sideline drift keeps its distance from the chain crew", () => {
  const reach = Math.atan(Math.tan((33 * Math.PI) / 180) * (21 / 9));
  for (let los = 1; los <= 99; los += 2) {
    for (const togo of [1, 10, 25]) {
      const spot = { los, togo };
      const at = chainSpots(spot);
      for (const road of [false, true]) {
        const d = side.createSidelineDrift();
        const key = {};
        const from = v.sidelineCamera(road, los, {}, togo);
        let cam;
        for (let i = 0; i < 90; i++) cam = d.aim({ ...from }, key, 0.1, { spot });
        assert.ok(Math.hypot(cam.x - from.x, cam.y - from.y) > 1, `moves at ${los}`);
        const crew = road ? [[at.x, at.back], [at.x, at.front], [at.boxX, at.box]] : [[-CHAINS.off, at.front], [-(CHAINS.off - CHAINS.nearer), at.box]];
        for (const [x, y] of crew) {
          const far = Math.hypot(x - cam.x, y - cam.y);
          const seen = Math.abs(v.angleDiff(cam.yaw, Math.atan2(y - cam.y, x - cam.x))) < reach;
          assert.ok(far > 3 && !(seen && far < 11), `los ${los}, ${togo} to go: a marker ${far.toFixed(1)} yd away`);
        }
      }
    }
  }
});
