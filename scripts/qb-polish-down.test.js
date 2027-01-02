// Sacks and scramble tackles seen from the helmet, the run out of bounds,
// and the pacing from the whistle into the replay.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import * as v from "../qb/fp/js/view.js";
import { planFall, fallAt, RUN_OUT } from "../qb/fp/js/camera/down-fall.js";
import { endHold, createHoldDrift, DOWN_HOLD } from "../qb/fp/js/camera/down-hold.js";
import { createDownRoom as createOldRoom, ROOM } from "../qb/fp/js/camera/down-room.js";
import { SACKED, endTiming } from "../qb/fp/js/interface/contact-flow.js";
import { createAftermath } from "../qb/fp/js/motion/aftermath.js";
import { BANNER_MIN } from "../qb/fp/js/hud/live-banner-words.js";
import { fallTold, tellFall } from "../qb/js/gameday/down-view.js";
import { createTackleRoom } from "../qb/gfx/camera/tackle-room.js";
import { runOutOf } from "../qb/gfx/anim/down-out.js";
import { eyeFall, fromHelmet } from "../qb/gfx/anim/layers/takedown/helmet.js";
import { createInside, FRONT } from "../qb/gfx/anim/pairs/takedown/inside.js";
import { readTackle } from "../qb/gfx/anim/pairs/takedown/read.js";
import { makePlan } from "../qb/gfx/anim/pairs/takedown/plan.js";
import { createPoser } from "../qb/gfx/anim/pairs/takedown/pose.js";
import { bodyOf } from "../qb/gfx/anim/pairs/replay.js";

const DT = 1 / 60, UP = Math.PI / 2;
const context = (more = {}) => ({ eye: [20, 30, 1.8], qbX: 20, qbY: 30, look: { yaw: 0, pitch: 0 }, mouseLook: true, ball: [20, 30, 1.5], deadFor: 0, calm: false, glide: true, lead: 0, softLook: false, aspect: 16 / 9, frame: true, polish: true, ...more });
const FROM = { x: 20, y: 30, z: 1.8, yaw: UP, pitch: -0.07, roll: 0, fov: 66 };

// A quarterback at (20, 30) met by a man `off` radians to the left of downfield.
function play({ kind = "sack", off = 0.4, span = 0.6, close = 5, fall = "back" } = {}) {
  const qb = { id: "q", side: "O", pos: "QB", x: 20, y: 30, vx: 0, vy: 0, facing: UP };
  const d = { id: "d", side: "D", x: 20 + Math.cos(UP + off) * 0.6, y: 30 + Math.sin(UP + off) * 0.6, vx: 0, vy: 0 };
  const e = { id: "e", side: "D", x: 20.3, y: 31.5, vx: 0, vy: -3 };
  const s = { physics: 2, phase: "live", t: 2.9, los: 36, ballX: 20, qb, qbSet: true, qbRunner: kind !== "sack", drop: { setTime: 2 }, offense: [qb], defense: [d, e], byId: { q: qb, d, e }, ball: { state: "held", x: 20, y: 30 }, result: null };
  const T = { t0: 3, t1: 3 + span, fallT: 3 + span - 0.35, carrier: "q", by: "d", helpers: [], kind, angle: off, close, fall, at: { x: 20, y: 30 }, spot: { x: 20, y: 30 }, hit: { cvx: 0, cvy: 0, dvx: 0, dvy: -close, facing: UP } };
  return { s, T };
}

// Plays it through the camera. Returns the views from contact on.
function watch({ s, T }, { dt = DT, after = 0.4, more = {} } = {}) {
  const view = v.createView(), ctx = context(more), rows = [];
  for (let i = 0; i < 12; i++) v.updateView(view, s, ctx, dt);
  s.tackle = T; s.t = T.t0;
  let dead = 0;
  for (let i = 0; i < 1000 && dead < after; i++) {
    if (s.phase === "live") {
      s.t += dt;
      if (s.t >= T.t1) { s.t = T.t1; s.phase = "dead"; s.result = { kind: T.kind === "sack" ? "sack" : "scramble", by: "d", yards: -5 }; }
    } else ctx.deadFor = dead += dt;
    v.updateView(view, s, ctx, dt);
    rows.push({ ...view, t: s.t - T.t0 + dead });
  }
  return { view, ctx, rows };
}

test("sacked, the view starts down with the hit, lands by the whistle and settles", () => {
  const P = play();
  const { rows, view, ctx } = watch(P);
  const at = (t) => rows.find((r) => r.t >= t - 1e-6);
  assert.ok(at(0.15).z < 1.75 && Math.abs(at(0.15).roll) > 0.03, "the hit shows at once");
  assert.ok(at(0.6).z < 0.75, `down at the whistle (${at(0.6).z})`);
  const end = rows.at(-1);
  assert.ok(end.roll < -0.15, "hit from the left, he leans right");
  assert.ok(end.pitch > -0.15 && end.pitch < 0.25, "ends near level, on the men around him");
  assert.ok(Math.abs(end.z - rows.at(-4).z) < 0.01, "settled");
  const F = fallTold(P.s);
  assert.ok(F.keep && Math.abs(F.bear - end.yaw) < 0.6, "the rusher is kept in the picture");
  v.updateView(view, P.s, ctx, 0);
  assert.deepEqual([view.z, view.yaw, view.roll], [end.z, end.yaw, end.roll], "a held frame stays");
  for (const dt of [1 / 20, 1 / 144]) {
    const o = watch(play(), { dt }).rows.at(-1);
    assert.ok(Math.abs(o.z - end.z) < 0.02 && Math.abs(o.roll - end.roll) < 0.02 && Math.abs(o.pitch - end.pitch) < 0.02, `same at ${1 / dt} fps`);
  }
  const calm = watch(play(), { more: { calm: true } }).rows.at(-1);
  assert.ok(Math.abs(calm.roll) < Math.abs(end.roll) * 0.5, "gentler with reduced motion");
});

test("each tackle on a scramble falls its own way", () => {
  const pose = (o) => { const { s, T } = play(o); return fallAt(planFall(s, T, "d", false, FROM), 3, {}); };
  const mid = (o) => { const { s, T } = play(o); const F = planFall(s, T, "d", false, FROM); return fallAt(F, F.lands - Math.min(F.lands, 0.7) * 0.6, {}); };
  const hit = { kind: "hit", off: 0.3, close: 8, fall: "back" }, drag = { kind: "drag", off: 2.8, close: 2.5, fall: "forward", span: 1.3 };
  assert.ok(mid(hit).pitch > 0.05 && mid(drag).pitch < -0.1, "back off a hit in front, forward when dragged from behind");
  assert.ok(pose({ kind: "wrap", off: 1.5, fall: "side" }).roll < 0 && pose({ kind: "wrap", off: -1.5, fall: "side" }).roll > 0);
  assert.ok(Math.abs(pose({ kind: "wrap", off: 1.5, close: 9 }).roll) > Math.abs(pose({ kind: "wrap", off: 1.5, close: 2 }).roll) + 0.05, "harder hits lean further");
  const { s, T } = play({ kind: "wrap", off: -0.5 });
  const F = planFall(s, T, "d", false, FROM);
  assert.ok(F.keep && Math.abs(F.bear - F.toYaw) < 0.5, "a tackler in front stays in view");
  assert.ok(watch(play({ kind: "wrap", span: 0.9 })).rows[8].z < 1.75, "starts at contact");
  assert.ok(eyeFall({ t0: 3, fallT: 3.5, t1: 3.9, kind: "wrap" }, 3.15) > 0.05, "and so does the drawn eye");
});

test("a sack's settle is brief and only from the helmet", () => {
  const { s, T } = play();
  Object.assign(s, { tackle: T, t: T.t1, phase: "dead", result: { kind: "sack", by: "d" } });
  assert.equal(endTiming(s, () => true, () => true), SACKED.settle);
  assert.equal(endTiming({ ...s, tackle: null }, () => true, () => true), SACKED.late);
  assert.equal(endTiming(s, () => true, () => false), v.POST_PLAY_TIMING.instant);
  assert.ok(SACKED.settle.replay <= 0.3);
  for (const k of Object.values(SACKED)) assert.ok(k.whistle < k.replay && k.replay - k.whistle < BANNER_MIN);
  assert.ok(fromHelmet({ eyes: "q", steadyEye: true }, s) && !fromHelmet({ eyes: "q" }, s) && !fromHelmet({ eyes: "q", steadyEye: true, replay: true }, s));
});

test("run out of bounds, the view carries on and slows", () => {
  const { s } = play({ kind: "wrap" });
  Object.assign(s.qb, { x: -0.1, y: 40, vx: -5, vy: 5 });
  const view = v.createView(), ctx = context({ eye: [-0.1, 40, 1.8], qbX: -0.1, qbY: 40 });
  for (let i = 0; i < 20; i++) v.updateView(view, s, ctx, DT);
  Object.assign(s, { phase: "dead", result: { kind: "scramble", oob: true, yards: 4 } });
  const at = [];
  for (let i = 0; i < 60; i++) { ctx.deadFor = i * DT; v.updateView(view, s, ctx, DT); at.push([view.x, view.y]); }
  const went = (a, b) => Math.hypot(at[b][0] - at[a][0], at[b][1] - at[a][1]);
  assert.ok(went(0, 59) > 1.5 && went(0, 59) <= RUN_OUT.most + 0.1, `carried ${went(0, 59)} yd`);
  assert.ok(went(0, 10) > 3 * went(40, 50), "slowing");
});

test("bodies keep off the lowered view on both renderers", () => {
  const P = play({ kind: "wrap" });
  watch(P, { after: 0.1 });
  const F = fallTold(P.s), e = P.s.byId.e;
  const shifts = createOldRoom().shift(P.s, 1);
  assert.ok(Math.hypot(e.x - F.x, e.y - F.y) > 2 && Math.hypot(P.s.byId.d.x - F.x, P.s.byId.d.y - F.y) > ROOM.hit - 0.05);
  v.restoreNearLens(shifts);
  assert.deepEqual([e.x, e.y], [20.3, 31.5]);
  const room = createTackleRoom(), view = { live: P.s, frame: { state: P.s, eyes: "q", steadyEye: true }, dt: 0.1, scale: 1 };
  const body = () => ({ head: [F.x, F.y + 1.2, 1.7], chest: [F.x, F.y + 1.2, 1.4], neck: [F.x, F.y + 1.2, 1.5], pelvis: [F.x, F.y + 1.2, 1], arms: [], legs: [] });
  let o = null;
  for (let i = 0; i < 10; i++) { assert.ok(room.begin(view, "q", [F.x, F.y, F.z], false)); o = room.push("e", body(), [F.x, F.y, F.z], view, null); }
  assert.ok(Math.hypot(o[0], 1.2 + o[1]) > 1.9, "a bystander is held off");
});

test("the drawn tackler stays in front of the lens and off it", () => {
  for (const kind of ["sack", "wrap"]) {
    const { s, T } = play({ kind, off: 0.5 });
    Object.assign(s, { tackle: T, t: T.t0, setup: { seed: 7 } });
    const F = planFall(s, T, "d", kind === "sack", FROM);
    tellFall(s, F);
    const P = makePlan(readTackle(s), { bearing: UP + 0.5, near: {} }, () => "receiver", 1);
    const pose = createPoser(P), take = { P, scale: 1, told: { t0: P.t0, fallT: P.fallT, t1: P.t1, kind } };
    const inside = createInside(), f = { state: s, frame: { state: s, eyes: "q", steadyEye: true } }, o = {};
    let b;
    for (let t = 0; t <= 0.8; t += 1 / 30) {
      fallAt(F, t, o); F.z = o.z;
      assert.ok(inside.begin(f, take, T.t0 + t, 20, 30));
      const Q = pose(T.t0 + t, 20, 30)[1];
      b = bodyOf(inside.clear(P.men[1], Q, 1 / 30, 1));
      assert.ok(inside.again(P.men[1], Q) !== Q);
    }
    const off = Math.atan2(b.head[1] - F.y, b.head[0] - F.x) - F.toYaw;
    assert.ok(Math.abs(off) < 0.7, `${kind}: in view (${off})`);
    assert.ok(Math.hypot(b.head[0] - F.x, b.head[1] - F.y) > FRONT.near - 0.1, `${kind}: off the lens`);
  }
});

test("a man who joins the tackle keeps to the side he came from", () => {
  for (const side of [1, -1]) {
    const { s, T } = play({ kind: "gang", off: 0.2, span: 0.8 });
    T.helpers = [{ id: "e", t: 3.4 }];
    Object.assign(s, { tackle: T, t: T.t0, setup: { seed: 7 } });
    const F = planFall(s, T, "d", false, FROM);
    F.drawn = new Map([["e", [20 + Math.cos(F.toYaw + side * 0.7) * 2.7, 30 + Math.sin(F.toYaw + side * 0.7) * 2.7]]]);
    tellFall(s, F);
    const P = makePlan(readTackle(s), { bearing: UP + 0.2, near: { e: UP - side * 1.2 } }, () => "receiver", 1);
    const pose = createPoser(P), take = { P, scale: 1, told: { t0: P.t0, fallT: P.fallT, t1: P.t1, kind: "gang" } };
    const inside = createInside(), f = { state: s, frame: { state: s, eyes: "q", steadyEye: true } }, o = {};
    for (let t = 0.4; t <= 1.2; t += 1 / 30) {
      fallAt(F, t, o); F.z = o.z;
      assert.ok(inside.begin(f, take, T.t0 + t, 20, 30));
      const Q = pose(T.t0 + t, 20, 30)[2];
      const b = bodyOf(inside.clear(P.men[2], Q, 1 / 30, 1));
      assert.deepEqual(bodyOf(inside.again(P.men[2], Q)).chest, b.chest);
      const dx = b.chest[0] - F.x, dy = b.chest[1] - F.y;
      assert.ok((Math.atan2(dy, dx) - F.toYaw) * side > 0.7, "on his own side");
      assert.ok(Math.hypot(dx, dy) > 2, "off the lens");
    }
  }
});

test("the replay's end hold is shorter and drifts gently", () => {
  assert.ok(endHold({ kind: "complete" }) <= 1 && endHold({ kind: "sack" }) < 1.5 && endHold({ kind: "complete" }, false) >= 0.8);
  const { s, T } = play();
  Object.assign(s, { tackle: T, phase: "dead", result: { kind: "complete" } });
  const told = [];
  const side = { tell: (n) => (n ? (told.push({ ...n }), 1.4) : 0), drawnEarly: () => true };
  const open = (q) => {
    const app = { frames: [0, 1, 2], loopReplay: { i: 2, speed: 1, paused: false, hold: 0.55 } };
    createAftermath({ app, view: { mode: "sky" }, picture: () => ({ isNew: true, world: { world: { parts: { players: { core: { aftermath: side } } } } } }) }).frame(q, { step: 2 }, DT);
    return app.loopReplay.hold;
  };
  assert.equal(open(s), DOWN_HOLD.down);
  const out = { ...s, tackle: null, carrier: "q", result: { kind: "complete", oob: true, yards: 5 } };
  assert.equal(open(out), DOWN_HOLD.out);
  assert.ok(told.at(-1).out && runOutOf(told.at(-1)) > 0, "a run out of bounds plays on");
  assert.equal(runOutOf({ state: out }), 0, "only when the page asks");

  const D = createHoldDrift(), app = { frames: new Array(100), loopReplay: { i: 99, hold: 1, paused: false } };
  const cam = () => D.frame({ x: 20, y: 0, z: 20, yaw: UP, pitch: -0.6, fov: 50 }, s, app, DT, true);
  let c;
  for (let i = 0; i < 50; i++) c = cam();
  assert.ok(D.on && c.z < 19.8 && c.z > 18.5);
  app.loopReplay.paused = true;
  assert.equal(cam().z, c.z, "paused, it holds");
  Object.assign(app.loopReplay, { paused: false, hold: 0, i: 0 });
  assert.equal(cam().z, 20, "gone with the cut back to the start");
});

test("the page waits out every tackle and offers Slide once Space slides", () => {
  const main = fs.readFileSync(new URL("../qb/fp/js/main.js", import.meta.url), "utf8");
  assert.ok(!/pp\.blocked/.test(main));
  assert.match(main, /if \(!justCrossed\(s\)\) \{\s*out\.push\(btn\("Slide"/);
  assert.match(main, /const feet = .*justCrossed\(s\)/);
});
