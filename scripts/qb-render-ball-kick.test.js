"use strict";

// Kicks drawn in the sideline view of Situations (qb/gfx/football/kick*.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", file)).href);
const DT = 1 / 60, MID = 160 / 6;
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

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
  const el = () => ({ anims: [], animate(keys, o) { const a = { keys, o, on: true, cancel() { a.on = false; } }; this.anims.push(a); return a; } });
  const R = { motion, banner: el(), card: el(), shown: null, timers, sounds: [], clock: 0, frames: [] };
  R.held = () => [R.banner, R.card].some((e) => e.anims.some((a) => a.on && a.keys[1].opacity === 0));
  R.start = (e) => {
    const res = motion.kicks.start({ game: { seedKey: "t", sitGame: { clock: 100, us: 3, them: 7, drives: [] } }, state: s, road, calm, world, banner: R.banner, card: R.card, shown: () => R.shown, sfx: (n) => R.sounds.push(n), later: (fn, ms) => { const t = { fn, at: R.clock + ms }; timers.push(t); return t; }, cancel: (t) => { t.fn = null; }, ...e });
    R.shown = { kind: e.kind };
    R.cut = true;
    return res;
  };
  R.wait = (ms) => {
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

test("a good kick goes between the uprights and over the bar", async () => {
  const { paths } = await mods(), P = paths.POSTS;
  for (let d = 18; d <= 68; d += 5) for (let seed = 1; seed < 12; seed++) {
    const K = paths.kickPath(fg(d, true, { ballX: MID + (seed % 3 - 1) * 3 }), seed);
    const at = K.at(K.land);
    assert.ok(Math.abs(at[1] - P.y) < 1e-6 && Math.abs(at[0] - P.x) < P.half - 1, `${d} ${at}`);
    assert.ok(at[2] > P.bar + 1.2 && at[2] < P.top, `${d} ${at}`);
    assert.ok(Math.abs(K.from[1] - (P.y - d)) < 1e-6);
    assert.ok(K.land >= 1 && K.land <= 2.2);
    assert.ok(K.rest[1] < 123.5);
  }
  const pat = paths.kickPath({ kind: "pat", good: true, los: 40, ballX: 24 }, 3);
  assert.deepEqual(pat.from.slice(0, 2), [MID, P.y - 33]);
});

test("misses go wide, off an upright, or fall short only from far out", async () => {
  const { paths } = await mods(), P = paths.POSTS;
  const seen = (d) => { const n = {}; for (let s = 0; s < 200; s++) { const K = paths.kickPath(fg(d, false), s); n[K.way] = (n[K.way] || 0) + 1; } return n; };
  const near = seen(35), far = seen(62);
  assert.ok(near.wide > 50 && near.post > 30 && !near.short, JSON.stringify(near));
  assert.ok(far.wide > 30 && far.post > 15 && far.short > 40, JSON.stringify(far));
  for (let s = 0; s < 20; s++) {
    const wide = paths.kickPath(fg(45, false), s, "wide");
    assert.ok(Math.abs(wide.to[0] - P.x) > P.half + 2);
    const post = paths.kickPath(fg(45, false), s, "post");
    assert.ok(Math.abs(Math.abs(post.to[0] - P.x) - P.half) < 0.3 && post.to[2] > P.bar && post.to[2] < P.top);
    assert.ok(post.rest[1] < P.y);
    const short = paths.kickPath(fg(62, false), s, "short");
    assert.ok(short.to[1] < P.y - 3 && short.rest[1] < P.y);
  }
});

test("punts and kickoffs come down where the result says", async () => {
  const { paths } = await mods();
  for (let s = 0; s < 10; s++) {
    const K = paths.kickPath(punt(25, { oppSpot: 33 }), s);
    assert.equal(K.to[1], 67);
    assert.ok(K.at(K.land / 2)[2] > 14 && K.land <= 2.5);
    const tb = paths.kickPath(punt(62, { touchback: true, oppSpot: 20 }), s);
    assert.ok(tb.to[1] > 100 && tb.to[1] < 110 && Math.abs(tb.to[0] - MID) > 5);
    const pin = paths.kickPath(punt(60, { oppSpot: 4 }), s);
    assert.ok(pin.to[1] === 96 && pin.rest[1] < 100);
    assert.ok(paths.kickPath(punt(1, { oppSpot: 57 }), s).from[1] > -10);
    const ko = paths.kickPath({ kind: "kickoff", kickoff: { touchback: true, spot: 35 } }, s);
    assert.ok(ko.from[1] === 35 && ko.to[1] > 100);
    const ret = paths.kickPath({ kind: "kickoff", kickoff: { touchback: false, spot: 28 } }, s);
    assert.ok(ret.to[1] >= 80 && ret.to[1] < 100);
    for (const k of [{ recovered: true, spot: 45 }, { recovered: false, spot: 55 }]) {
      const on = paths.kickPath({ kind: "onside", kickoff: k }, s);
      assert.equal(on.rest[1], 45);
      assert.ok(Math.abs(on.hits[0] + M.kick.LEAD - 0.25) < 0.01);
    }
  }
  assert.equal(paths.kickPath({ kind: "drop" }, 1), null);
});

test("the kick is drawn in view, the crowd answers on landing and the camera comes home", async () => {
  await mods();
  const cases = [[fg(40), 77], [fg(64, false), 53], [{ kind: "pat", good: true, los: 70, ballX: MID }, 99], [punt(20, { oppSpot: 38 }), 30], [punt(8, { oppSpot: 50 }), 40], [punt(62, { touchback: true, oppSpot: 20 }), 25], [{ kind: "kickoff", kickoff: { spot: 30 } }, 25], [{ kind: "onside", kickoff: { recovered: true, spot: 45 } }, 45]];
  for (const [w, h, road] of [[1280, 720, false], [1280, 720, true], [390, 844, false], [844, 390, true]]) for (const [e, next] of cases) {
    const R = rig({ w, h, road, next });
    const { react } = R.start(e);
    assert.ok(R.held());
    R.run(6.5, 1 / 30);
    const air = R.frames.filter((f) => f.out && f.out.flying);
    const K = air[0].K, name = `${e.kind} ${w}x${h} ${road}`;
    assert.ok(Math.abs(react - (K.land + M.kick.LEAD) * 1000) < 1);
    assert.ok(air.filter((f) => inView(f.seen)).length >= air.length * 0.95, name);
    assert.ok(air.some((f) => f.out.trail && f.out.vel && f.out.rate && f.out.far === 1), name);
    for (const f of air) assert.ok(f.out.size / (2 * f.seen.d * Math.tan((f.cam.fov * Math.PI) / 360)) > 0.012, name);
    assert.equal((R.frames[0].cam.x > MID), road, "stays on its own side");
    assert.ok(!R.held());
    const end = R.frames.at(-1);
    assert.equal(end.out, null); assert.equal(end.t, null); assert.deepEqual(end.cam, end.base);
    const last = R.frames.filter((f) => f.t !== null).at(-1);
    assert.ok(dist([last.cam.x, last.cam.y, last.cam.z], [last.base.x, last.base.y, last.base.z]) < 0.2, name);
  }
});

test("with reduced motion the camera stays still and the kick stays in view", async () => {
  await mods();
  for (const [e, next] of [[fg(64), 53], [punt(10, { oppSpot: 48 }), 40], [punt(30, { oppSpot: 28 }), 25]]) for (const [w, h] of [[1280, 720], [390, 844]]) {
    const R = rig({ w, h, next, calm: true });
    R.start(e); R.run(4, 1 / 30);
    for (const f of R.frames) { assert.deepEqual(f.cam, f.base); assert.ok(!f.extra.aimed); }
    const air = R.frames.filter((f) => f.out && f.out.flying);
    assert.ok(air.length > 20 && air.filter((f) => inView(f.seen)).length >= air.length * 0.9, `${e.kind} ${w}`);
  }
});

test("kicks repeat exactly, hold on a held frame and agree across frame rates", async () => {
  await mods();
  const at = (dt) => { const R = rig({ next: 67 }); R.start(fg(50, false)); R.step(0); R.run(1, dt); return R; };
  const a = at(1 / 20), b = at(1 / 120), c = at(1 / 20);
  assert.deepEqual(a.frames.at(-1).out.at, c.frames.at(-1).out.at);
  assert.ok(dist(a.frames.at(-1).out.at, b.frames.at(-1).out.at) < 1e-6);
  const held = a.step(0);
  assert.deepEqual(held.out.at, a.frames.at(-2).out.at);
  assert.deepEqual(held.cam, a.frames.at(-2).cam);
});

test("leaving mid-kick cleans up and gives the result back", async () => {
  await mods();
  // Gone to the next snap: no more frames come.
  let R = rig(); R.start(fg(50)); R.run(0.4);
  assert.ok(R.held());
  R.shown = null; R.wait(150);
  assert.ok(!R.held());
  // Another view opens without a kick.
  R = rig(); R.start(fg(50)); R.run(0.4);
  R.shown = { kind: "opp" };
  const f = R.step();
  assert.equal(f.out, null); assert.deepEqual(f.cam, f.base); assert.ok(!R.held());
  // A kickoff straight after a field goal.
  R = rig(); R.start(fg(50)); R.run(0.4);
  R.start({ kind: "kickoff", kickoff: { spot: 30 } });
  assert.equal(R.banner.anims.filter((a) => a.on).length, 1);
  assert.equal(R.step().K.kind, "kickoff");
  // Whatever holds the result back ends by itself.
  for (const a of R.card.anims) assert.ok(a.o.duration < 4000);
  assert.equal(R.motion.kicks.start({ kind: "nope" }), null);
  assert.ok(!R.held());
  // Without any of the page's extras.
  const bare = M.kick.createKicks();
  assert.ok(bare.start({ kind: "fg", good: true, dist: 40 }).react > 0);
  assert.ok(bare.frame({ view: {}, cam: { x: 0, y: 50, z: 2, yaw: 1.3, pitch: 0.1, roll: 0, fov: 50 }, dt: 0.016, w: 1280, h: 720, extra: {} }));
});
