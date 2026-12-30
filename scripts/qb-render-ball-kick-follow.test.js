"use strict";

// What keeps a kick's result hidden until it lands, and how the ball is drawn
// (qb/gfx/football/kick*.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", file)).href);
const DT = 1 / 60, MID = 160 / 6;

let M;
async function mods() {
  if (M) return M;
  const [f, h, B, kick, paths, cams, side, view] = await Promise.all(["gfx/football/flight.js", "gfx/football/handling.js", "gfx/anim/ball.js", "gfx/football/kick.js", "gfx/football/kick-path.js", "gfx/football/kick-cam.js", "fp/js/camera/sideline.js", "fp/js/view.js"].map(load));
  return (M = { f, h, B, kick, paths, cams, side, view });
}

const BOARD = { at: [MID, 161.35, 42.73], w: 38, h: 19 };
const fg = (d, good = true, o = {}) => ({ kind: "fg", good, dist: d, los: 117 - d, ballX: MID, over: { kind: good ? "fg" : "fgMiss", oppSpot: 35 }, ...o });
const punt = (los, over, o = {}) => ({ kind: "punt", los, ballX: MID, over: { kind: "punt", ...over }, ...o });

// The sideline view as main.js drives it, with a stand-in for the page.
function rig({ w = 1280, h = 720, road = false, next = 60, calm = false } = {}) {
  const { f, B, side, view } = M;
  const qb = { id: "o_QB", side: "O", x: 26, y: 25, vx: 0, vy: 0, facing: Math.PI / 2 };
  const s = { phase: "dead", t: 3, los: next, ballX: MID, formation: "gunTrips", qb, offense: [qb], defense: [], byId: { o_QB: qb }, ball: { state: "dead", x: -999, y: -999, z: -10 }, carrier: null, result: null, throwInfo: null };
  const motion = B.createBallMotion();
  const world = { board: BOARD, staging: { clear: { things: [] } } };
  const drift = side.createSidelineDrift();
  const timers = [];
  const el = () => ({ anims: [], own: [], on: {}, addEventListener(t, f) { this.on[t] = f; }, removeEventListener(t) { delete this.on[t]; }, getAnimations() { return this.own; }, animate(keys, o) { const a = { keys, o, on: true, still: false, cancel() { a.on = false; }, pause() { a.still = true; }, play() { a.still = false; } }; this.anims.push(a); return a; } });
  const R = { motion, banner: el(), card: el(), buttons: el(), kept: false, frees: 0, paused: false, replay: false, shown: null, timers, sounds: [], clock: 0, frames: [] };
  R.held = () => [R.banner, R.card, R.buttons].some((e) => e.anims.some((a) => a.on && a.keys[1].opacity === 0));
  R.start = (e) => {
    const res = motion.kicks.start({ game: { seedKey: "t", sitGame: { clock: 100, us: 3, them: 7, drives: [] } }, state: s, road, calm, world, banner: R.banner, card: R.card, buttons: R.buttons, keep: () => { R.kept = true; let on = true; return () => { if (on) { on = false; R.kept = false; R.frees++; } }; }, paused: () => R.paused, replaying: () => R.replay, shown: () => R.shown, sfx: (n) => R.sounds.push(n), later: (fn, ms) => { const t = { fn, at: R.clock + ms }; timers.push(t); return t; }, cancel: (t) => { t.fn = null; }, ...e });
    R.shown = { kind: e.kind };
    R.cut = true;
    return res;
  };
  R.wait = (ms) => { while (ms > 100) { R.wait(100); ms -= 100; }
    R.clock += ms;
    for (const t of timers.splice(0)) if (t.fn) { if (t.at <= R.clock) t.fn(); else timers.push(t); }
  };
  R.step = (dt = DT) => {
    R.wait(dt * 1000);
    const cam = view.sidelineCamera(road, next, {}, 10);
    drift.aim(cam, R.shown, dt, { aspect: w / h, height: h, now: R.clock / 1000, calm, world });
    const base = { ...cam }, extra = {};
    const k = motion.kicks.frame({ view: R.shown, cam, dt, now: R.clock / 1000, w, h, world, state: s, extra });
    const cp = Math.cos(cam.pitch), half = Math.tan((cam.fov * Math.PI) / 360);
    const v = { at: [cam.x, cam.y, cam.z], ...M.h.viewFrame([Math.cos(cam.yaw) * cp, Math.sin(cam.yaw) * cp, Math.sin(cam.pitch)]), half, perYard: h / (2 * half), pxH: h };
    const d = { play: s, ctx: { deadFor: R.clock / 1000, replay: false, huddle: false }, info: new Map(), holder: null, lead: 0, dt: R.cut ? 0 : dt, cut: R.cut, rewound: false, tape: null, shift: dt, loose: true, list: [], men: [] };
    R.cut = false;
    const out = motion.step({ state: s, ballScale: 1, ...(k ? { ...extra, kick: k } : {}) }, d, v);
    if (out) {
      assert.ok([...out.at, ...out.pose.nose, ...out.pose.lace, out.size, out.smear].every(Number.isFinite), "finite");
      assert.ok(Math.abs(f.dot(out.pose.nose, out.pose.lace)) < 1e-6);
    }
    assert.ok(Object.values(cam).every(Number.isFinite));
    const fr = { t: k ? k.t : null, K: k && k.K, out, cam, base, extra, seen: out && M.cams.seen(cam, w / h, out.at) };
    R.frames.push(fr);
    return fr;
  };
  R.run = (secs = 6, dt = DT) => { for (let i = 0; i < Math.round(secs / dt); i++) R.step(dt); return R.frames; };
  return R;
}
const inView = (p) => p && p.d > 0 && p.x > 0 && p.x < 1 && p.y > 0 && p.y < 1;

const all = (R) => [R.banner, R.card, R.buttons];
const faded = (e) => e.anims.some((a) => a.keys[0].opacity === 0 && a.keys[1].opacity === 1);

test("scores and buttons wait for the ball and come back with the banner", async () => {
  await mods();
  const R = rig({ next: 72 });
  const { react } = R.start(fg(45));
  assert.ok(R.kept && all(R).every((e) => e.anims.length === 1));
  let stopped = false;
  R.buttons.on.click({ stopImmediatePropagation() { stopped = true; }, preventDefault() {} });
  assert.ok(stopped, "unseen buttons take no taps");
  R.run(react / 1000, 1 / 30);
  assert.ok(R.kept && R.held());
  R.run(0.5, 1 / 30);
  assert.ok(!R.kept && !R.held() && R.frees === 1);
  assert.ok(all(R).every(faded) && !R.buttons.on.click);
  R.run(5, 1 / 30);
  assert.equal(R.frees, 1);
});

test("an element's own entrance plays again, and reduced motion skips it", async () => {
  await mods();
  let R = rig();
  const own = { currentTime: 900, playState: "finished", effect: { getComputedTiming: () => ({ endTime: 300 }) }, play() { this.playState = "running"; } };
  R.card.own = [own];
  R.start(fg(40)); R.run(2.5, 1 / 30);
  assert.equal(own.currentTime, 0); assert.equal(own.playState, "running");
  R = rig({ calm: true }); R.start(fg(40)); R.run(2.5, 1 / 30);
  assert.ok(!R.held() && !faded(R.banner));
});

test("a long pause keeps the result hidden; stopped frames let it go", async () => {
  await mods();
  const R = rig();
  R.start(fg(50)); R.run(0.5);
  R.paused = true; R.wait(10000);
  assert.ok(R.kept && R.held() && all(R).every((e) => e.anims[0].still));
  R.paused = false; R.run(0.3);
  assert.ok(R.kept && R.held() && all(R).every((e) => !e.anims[0].still));
  R.wait(5000);
  assert.ok(!R.kept && !R.held());
});

test("every exit gives the result back at once", async () => {
  await mods();
  for (const leave of [(R) => { R.shown = null; }, (R) => { R.shown = { kind: "opp" }; }, (R) => { R.replay = true; }]) {
    const R = rig(); R.start({ kind: "pat", good: true, los: 88 }); R.run(0.4);
    leave(R); R.wait(150);
    assert.ok(!R.kept && !R.held() && !faded(R.banner));
    R.replay = false; R.shown = R.shown || {};
    assert.equal(R.step().t, null, "the kick does not come back");
  }
  const R = rig(); R.start(fg(40)); R.run(0.4);
  R.start({ kind: "kickoff", kickoff: { spot: 30 } });
  assert.ok(R.kept && R.frees === 1);
  assert.equal(R.buttons.anims.filter((a) => a.on).length, 1);
});

test("the banner is seated through the resting camera", async () => {
  await mods();
  const R = rig({ next: 57 }); R.start(fg(60)); R.run(0.5);
  const f = R.frames.at(-1), p = [MID, 161.35, 33];
  const q = f.extra.seat(...p), s = M.cams.seen(f.base, 1280 / 720, p);
  assert.ok(Math.abs(q.x - s.x * 1280) < 1e-6 && Math.abs(q.y - s.y * 720) < 1e-6 && q.depth > 0);
  assert.equal(f.extra.seat(f.base.x, f.base.y - 50, 2), null);
});

test("retries of one missed kick miss in different ways", async () => {
  await mods();
  const ways = new Set();
  for (let i = 0; i < 30; i++) {
    const R = rig({ next: 57 });
    R.start(fg(60, false, { game: { seedKey: "daily:2026-12-29", options: { seedKey: `try-${i}` }, sitGame: { clock: 142, us: 34, them: 31, drives: [] } } }));
    ways.add(R.step().K.way);
  }
  assert.ok(ways.size >= 2, [...ways].join());
});

test("a long kick stays readable near the posts", async () => {
  await mods();
  const R = rig({ next: 57 }); R.start(fg(60)); R.run(2, 1 / 30);
  const air = R.frames.filter((f) => f.out && f.out.flying);
  for (const f of air) {
    assert.ok(f.out.size / (2 * f.seen.d * Math.tan((f.cam.fov * Math.PI) / 360)) > 0.03);
    assert.ok(f.out.tune.share <= 0.04);
  }
  assert.ok(air.some((f) => f.out.trail && f.out.trail.tune.gain > 1));
});
