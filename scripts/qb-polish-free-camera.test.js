// First person's cameras when the player scrambles freely
// (qb/fp/js/camera/free-scramble.js and free-scramble-tape.js).
import test from "node:test";
import assert from "node:assert/strict";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { command, createSnap, step } from "../qb/js/sim/engine.js";
import { freeReady, startFree } from "../qb/js/sim/free-scramble.js";
import { carried } from "../qb/js/gameday/world.js";
import { createView as createHands, trackView } from "../qb/gfx/anim/layers/eyes/view.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import * as v from "../qb/fp/js/view.js";
import * as T from "../qb/fp/js/camera/replay-tape.js";
import { bakeHelmet } from "../qb/fp/js/camera/replay-helmet.js";
import { bakeFilm } from "../qb/fp/js/camera/replay-film.js";
import { BREAK, ROOM, heldBack, keepInFilm, letGo, rideOn, ridesWith } from "../qb/fp/js/camera/free-scramble.js";
import { FREE_TAPE, freeSpan, freeTakeoff } from "../qb/fp/js/camera/free-scramble-tape.js";
import { DEEP_ROUTES, createEyesWatch, eyesLine } from "../qb/fp/js/eyes.js";
import { createTrack } from "../qb/fp/js/camera/track.js";
import { DT, DOWNFIELD, PHASES, SHAPES, camera, finite, inside, onScreen, record, see } from "./qb-camera-plays.js";

const GUN = { formation: "gunDoubles", concept: "curlFlat" };
const UNDER = { formation: "ucDoubles", concept: "verts" };

function snap(more = {}) {
  const s = createSnap({ seed: 11, knobs: KNOBS, los: 40, ballX: 160 / 6, dir: 1, down: 1, togo: 10, kill: "smash", coverage: "cover3", auto: true, ...GUN, ...SNAP_OPTIONS, freeScramble: true, playerEyes: true, ...more });
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    command(s, { type: "hut" });
    step(s);
  }
  assert.equal(s.phase, "live");
  return s;
}
// Nobody to bring him down, so that he gets where the test sends him.
const clear = (s) => {
  for (const d of s.defense) d.down = 99;
  return s;
};

// Legs of [x, y, until(s, seconds on this leg)] at a firm push, then a
// throw or nothing.
function steer(s, legs, end = null) {
  let i = 0, from = null, done = false;
  return () => {
    if (done || s.phase !== "live") return;
    if (from === null) {
      if (!freeReady(s)) return;
      from = s.t;
      command(s, { type: "move", x: legs[0][0], y: legs[0][1], manual: true, pace: 1 });
    }
    while (i < legs.length && legs[i][2](s, s.t - from)) {
      i++;
      from = s.t;
      if (i < legs.length) command(s, { type: "move", x: legs[i][0], y: legs[i][1], manual: true, pace: 1 });
    }
    if (i < legs.length) return;
    done = true;
    if (end !== "throw") return;
    const off = (p) => Math.abs(v.angleDiff(DOWNFIELD, Math.atan2(p.y - s.qb.y, p.x - s.qb.x)));
    const men = s.offense.filter((p) => v.eligible(s, p) && p.y > s.qb.y + 8).sort((a, b) => off(a) - off(b));
    assert.ok(men.length && command(s, { type: "throw", id: men[0].id, throwType: "bullet" }));
  };
}
const secs = (n) => (s, u) => u >= n;

// The page's handling of his eyes (draw() in main.js) and the world's
// carrying of a seated camera. `bridge` false leaves out app.eyeOff.
function page(s, { bridge = true, ...more } = {}) {
  const c = camera("helmet", more);
  const under = v.snapDuration(s) <= v.SNAP_TIME.center;
  const P = { ...c, shown: [s.qb.x, s.qb.y], eye: [s.qb.x, s.qb.y, 1.8] };
  let hidden = false, off = null, seat = null;
  P.frame = (st, dt, lead = 0) => {
    see(c.ctx, st);
    c.ctx.eye = P.eye;
    c.ctx.lead = lead;
    v.ballAhead(st, lead, c.ctx.ball);
    v.cameraOf(v.updateView(c.view, st, c.ctx, dt), st.t, c.cam, c.ctx.aspect);
    assert.ok(finite(c.cam));
    const cam = c.cam;
    const hide = under && (st.phase === "presnap" ? cam.y < st.qb.y - 0.15 : st.phase === "live" && !st.qbRunner && !st.scramble && !st.qbSet && cam.y < st.qb.y - (hidden ? 0.05 : 0.25) && (hidden || st.t < 0.1));
    if (hide) {
      P.shown = [cam.x, cam.y];
      P.eye = [st.qb.x, st.qb.y, 1.8];
      seat = off = null;
    } else {
      const me = [st.qb.x + st.qb.vx * lead, st.qb.y + st.qb.vy * lead + 0.2, 1.8];
      P.shown = carried([cam.x, cam.y], seat, me, { state: st }) || [cam.x, cam.y];
      P.me = seat = me;
      if (hidden && bridge) off = [cam.x - me[0], cam.y - me[1], 0];
      else if (off) {
        off = off.map((o) => o * Math.exp(-dt * 10));
        if (Math.hypot(...off) < 1e-3) off = null;
      }
      P.eye = off ? me.map((q, i) => q + off[i]) : me;
    }
    hidden = hide;
  };
  P.frame({ ...s, phase: "presnap" }, DT);
  return P;
}
function film(more = {}) {
  const c = camera("sky", more);
  c.frame = (s, dt, lead = 0) => {
    see(c.ctx, s);
    c.ctx.lead = lead;
    v.ballAhead(s, lead, c.ctx.ball);
    v.cameraOf(v.updateView(c.view, s, c.ctx, dt), s.t, c.cam, c.ctx.aspect);
    assert.ok(finite(c.cam));
  };
  return c;
}

// Runs the snap at `fps` and `scale` of real time for up to `most` seconds.
function run(s, go, cams, { fps = 60, scale = 1, most = 8, after = 0.5, each = () => {} } = {}) {
  const dt = 1 / fps;
  let acc = 0, dead = 0;
  for (let f = 0; f < most * fps / scale && dead < after; f++) {
    acc += dt * scale;
    while (acc >= DT - 1e-9) {
      acc -= DT;
      if (s.phase === "dead") dead += DT;
      else {
        go();
        step(s);
      }
    }
    const lead = s.phase === "dead" ? 0 : Math.max(0, acc);
    for (const c of cams) c.frame(s, dt, lead);
    each(dt, lead);
  }
}

// The fastest the drawn camera moved against his body, and turned.
function meter(s, P) {
  const m = { extra: 0, yaw: 0 };
  let was = null;
  m.tick = (dt, lead, on = true) => {
    const now = [P.shown[0], P.shown[1], s.qb.x + s.qb.vx * lead, s.qb.y + s.qb.vy * lead, P.view.yaw];
    if (was) {
      const u = [0, 1, 2, 3].map((i) => (now[i] - was[i]) / dt);
      if (on) {
        m.extra = Math.max(m.extra, Math.hypot(u[0] - u[2], u[1] - u[3]));
        m.yaw = Math.max(m.yaw, Math.abs(v.angleDiff(was[4], now[4])) / dt);
      }
    }
    was = now;
  };
  return m;
}

test("leaving an under-center drop early, the view eases onto his eyes", () => {
  for (const [fps, scale, bridge] of [[60, 1, true], [30, 1, true], [60, 0.2, true], [60, 1, false]]) {
    const s = clear(snap(UNDER));
    const P = page(s, { bridge });
    const m = meter(s, P);
    let gap = 0;
    run(s, steer(s, [[0.6, 0.8, secs(0.4)], [1, -0.3, secs(1)]]), [P], { fps, scale, most: 2, each: (dt, lead) => {
      if (!s.qbSet) gap = s.qb.y - P.shown[1];
      m.tick(dt, lead, !!s.qbSet);
    } });
    assert.ok(s.free, "he broke out");
    // (Closing a gap at the page's own pace starts at about ten gaps a second.)
    assert.ok(m.extra < Math.max(0, gap + 0.2) * BREAK.pace + 2, `no jump at ${fps} fps, scale ${scale}: ${m.extra}`);
    assert.ok(Math.hypot(P.shown[0] - P.me[0], P.shown[1] - P.me[1]) < 0.02, "and it is on his eyes after");
  }
});

test("however early the drop ends, the gap to his eyes closes smoothly", () => {
  for (const bridge of [true, false]) {
    const s = clear(snap(UNDER));
    const P = page(s, { bridge });
    const m = meter(s, P);
    let gap = 0;
    run(s, () => {
      if (s.t < 0.3 || s.free) return;
      gap = s.qb.y - P.shown[1];
      startFree(s);
      s.free.broke = s.t;
      s.qbSet = true;
      s.setPoint = { x: s.qb.x, y: s.qb.y };
    }, [P], { most: 1.4, each: (dt, lead) => m.tick(dt, lead, !!s.free) });
    assert.ok(gap > 0.3, `the view was held behind him (${gap})`);
    assert.ok(m.extra < (gap + 0.2) * BREAK.pace + 2, `no jump: ${m.extra}`);
    assert.ok(Math.abs(P.shown[1] - P.me[1]) < 0.02);
  }
  // His body in the picture already, the view goes on with him at once.
  const late = snap(UNDER);
  const L = camera();
  L.view.snapped = false;
  late.t = 0.6;
  heldBack(L.view, late, late.qb.y, late.qb.y + 0.1);
  startFree(late);
  late.free.broke = late.t += DT;
  late.qbSet = true;
  L.ctx.eye = [late.qb.x, late.qb.y + 0.17, 1.8];
  const on = letGo(L.view, late, L.ctx, { x: late.qb.x, y: L.ctx.eye[1] }).y;
  assert.ok(Math.abs(L.ctx.eye[1] - on - 0.1 * Math.exp(-DT * BREAK.pace)) < 1e-6, `no held frame: ${L.ctx.eye[1] - on}`);
  // A drop nobody steered out of is left as it was.
  const s = snap(UNDER);
  const { view, ctx } = camera();
  view.snapped = false;
  s.t = s.drop.setTime + 0.1;
  heldBack(view, s, 30, 31);
  assert.equal(letGo(view, s, ctx, { x: 0, y: 31 }).y, 31);
});

test("the world takes the view with him while it closes on his eyes", () => {
  const s = clear(snap(UNDER));
  const at = [10, 19.5], was = [10, 20, 1.8], now = [10.1, 20.1, 1.8];
  assert.equal(carried(at, was, now, { state: s }), null, "not before he steers");
  startFree(s);
  const to = carried(at, was, now, { state: s });
  assert.ok(to && Math.abs(to[0] - 10.1) < 1e-9 && Math.abs(to[1] - 19.6) < 1e-9);
  for (const more of [{ replay: true }, { tape: {} }, { cut: true }]) assert.equal(carried(at, was, now, { state: s, ...more }), null);
  assert.equal(carried([10, 10], was, now, { state: s }), null, "nor a camera far off");
  // The hands of the new renderer hang from the same spot.
  const V = createHands();
  const F = { eye: was, ctx: { eyes: "q" }, scale: 1, play: s, frame: { state: s }, lens: { x: 10, y: 19.5, z: 1.8, fwd: [0, 1, 0], fov: 66, aspect: 1.7 } };
  trackView(V, F, false, DT);
  F.eye = now;
  trackView(V, F, false, DT);
  assert.ok(V.seen && Math.abs(V.at[0] - to[0]) < 1e-9 && Math.abs(V.at[1] - to[1]) < 1e-9);

  // Over the whole way in the gap only shrinks.
  const q = clear(snap(UNDER));
  const P = page(q);
  let left = Infinity, first = 0;
  const go = steer(q, [[1, 0.2, secs(3)]]);
  run(q, () => {
    if (!q.free && q.t >= 0.3) {
      startFree(q);
      q.free.broke = q.t;
      q.qbSet = true;
      q.setPoint = { x: q.qb.x, y: q.qb.y };
    }
    go();
  }, [P], { fps: 30, most: 1.6, each: () => {
    if (!P.me) return;
    const gap = Math.hypot(P.shown[0] - P.me[0], P.shown[1] - P.me[1]);
    assert.ok(gap <= left + 1e-6, `gap grew from ${left} to ${gap}`);
    first ||= gap;
    left = gap;
  } });
  assert.ok(first > 0.3 && left < 0.02);
});

test("scrambling, cutting and stopping, the view stays on his eyes and holds its heading", () => {
  for (const [fps, scale] of [[60, 1], [30, 1], [60, 0.2]]) {
    const s = clear(snap());
    const P = page(s, { look: { yaw: 0.5, pitch: 0 } });
    let off = 0, top = 0;
    run(s, steer(s, [[1, 0, secs(1)], [-1, -0.3, secs(0.8)], [0, 0, secs(0.6)], [0, -1, secs(0.5)]]), [P], { fps, scale, most: 3.4, each: () => {
      if (!s.free) return;
      top = Math.max(top, Math.hypot(s.qb.vx, s.qb.vy));
      off = Math.max(off, Math.hypot(P.shown[0] - P.me[0], P.shown[1] - P.me[1]));
      assert.ok(Math.abs(v.angleDiff(P.view.yaw, DOWNFIELD + 0.5)) < 1e-6);
    } });
    assert.ok(top > 4, `he ran (${top})`);
    assert.ok(off < 1e-6, `no lag (${off})`);
  }
});

test("a throw on the run does not jolt the view, at 60 or 30 fps", () => {
  for (const fps of [60, 30, 24]) {
    const s = clear(snap());
    const P = page(s);
    const m = meter(s, P);
    let speed = 0;
    run(s, steer(s, [[1, -0.2, secs(1.5)]], "throw"), [P], { fps, after: 0.2, each: (dt, lead) => {
      if (s.phase === "live") speed = Math.hypot(s.qb.vx, s.qb.vy);
      m.tick(dt, lead, !!s.throwInfo && s.t - s.throwInfo.t < 0.5);
    } });
    assert.ok(s.throwInfo && speed > 4);
    assert.ok(m.extra < 0.5, `no jump at ${fps} fps: ${m.extra}`);
  }
});

test("crossing the line, the view comes round to downfield smoothly", () => {
  const s = clear(snap());
  const P = page(s, { look: { yaw: -0.9, pitch: 0 } });
  const m = meter(s, P);
  run(s, steer(s, [[0.3, 1, secs(9)]]), [P], { most: 3.5, each: (dt, lead) => m.tick(dt, lead, !!s.free) });
  assert.ok(s.qbRunner);
  assert.ok(m.extra < 0.5, `no jump (${m.extra})`);
  assert.ok(m.yaw < 3.5, `gentle turn (${m.yaw})`);
  assert.ok(Math.abs(v.angleDiff(P.view.yaw, DOWNFIELD)) < 0.05);
});

test("the live film camera keeps a roaming quarterback in the picture", () => {
  const deep = (s, u) => s.los - s.qb.y > 19 || u > 6;
  const wide = (s, u) => s.qb.x > 51 || u > 6;
  for (const [aspect, legs, end] of [[16 / 9, [[0, -1, deep]], "throw"], [16 / 9, [[1, -0.1, wide]], "throw"], [4 / 3, [[0.5, -1, deep], [0, 1, (s) => s.qbRunner]], null], [390 / 844, [[1, 0, wide]], null]]) {
    const s = clear(snap());
    const c = film({ aspect });
    let was = null, vel = null, jolt = 0, own = 0, moved = 0, x0 = null;
    run(s, steer(s, legs, end), [c], { most: 12, after: 0.3, each: (dt) => {
      const now = [c.cam.x, c.cam.y, s.qb.x, s.qb.y];
      x0 ||= now;
      moved = Math.max(moved, Math.hypot(now[0] - x0[0], now[1] - x0[1]));
      if (s.phase === "live") {
        const p = onScreen(c.cam, aspect, s.qb.x, s.qb.y, 0);
        assert.ok(p.y > -0.95 && Math.abs(p.x) < 0.98, `in view at ${aspect.toFixed(2)}: ${p.x}, ${p.y}`);
      }
      if (was && s.phase !== "dead") {
        const u = now.map((q, i) => (q - was[i]) / dt);
        if (vel) {
          jolt = Math.max(jolt, Math.hypot(u[0] - vel[0], u[1] - vel[1]));
          own = Math.max(own, Math.hypot(u[2] - vel[2], u[3] - vel[3]));
        }
        vel = u;
      }
      was = now;
    } });
    assert.ok(moved > 0.5, "it went with him");
    // (No sharper than his own first step.)
    assert.ok(jolt < Math.max(2, own + 1), `without a jolt (${jolt}, his own ${own})`);
  }
});

test("the chase sets off at the pace the film camera was riding with him", () => {
  const s = clear(snap());
  const c = film();
  run(s, steer(s, [[0, -1, secs(9)]]), [c], { most: 3 });
  assert.ok(s.qb.vy < -3);
  const f = { fx: createTrack(), fy: createTrack() };
  rideOn(f, c.view, s, c.ctx, DT);
  assert.ok(Math.abs(f.fy.v - s.qb.vy) < 1, `${f.fy.v} against ${s.qb.vy}`);
  // In slow motion too, through a throw.
  const r = clear(snap());
  const d = film();
  let was = null, vel = null, jolt = 0, rode = 0;
  run(r, steer(r, [[0, -1, (q, u) => q.los - q.qb.y > 17 || u > 5]], "throw"), [d], { scale: 0.2, most: 8, each: (dt) => {
    const u = was === null ? null : (d.cam.y - was) / dt;
    if (r.phase === "live" && u !== null) rode = Math.max(rode, -u);
    if (vel !== null && r.throwInfo && r.t - r.throwInfo.t < 0.1) jolt = Math.max(jolt, Math.abs(u - vel));
    was = d.cam.y;
    vel = u;
  } });
  assert.ok(r.throwInfo && rode > 0.5);
  assert.ok(jolt < 1, `in slow motion (${jolt})`);
});

test("the film camera holds still for a pocket step, on a pause, and on snaps nobody steered", () => {
  const s = clear(snap());
  const c = film();
  c.frame(s, DT);
  const at = [c.cam.x, c.cam.y];
  run(s, steer(s, [[1, 0, secs(0.12)], [0, 0, secs(1)]]), [c], { most: 1.4 });
  assert.ok(s.free);
  assert.deepEqual([c.cam.x, c.cam.y], at);

  const r = clear(snap());
  const d = film();
  run(r, steer(r, [[0, -1, secs(9)]]), [d], { most: 2.2 });
  assert.ok(ridesWith(r, d.ctx));
  const held = { ...d.cam };
  for (let i = 0; i < 5; i++) d.frame(r, 0);
  for (const k of ["x", "y", "z", "pitch", "yaw"]) assert.ok(Math.abs(d.cam[k] - held[k]) < 1e-9, k);

  const idle = snap();
  idle.qb.y = idle.los - 25;
  const out = { x: 26, y: 13, z: 21, pitch: -0.54, fov: 50 };
  assert.deepEqual(keepInFilm(idle, d.ctx, { ...out }), out);
  assert.equal(ridesWith(idle, d.ctx), false);
});

test("backed up to his own end line, the film camera slows and stays out of the stands", () => {
  const s = clear(snap({ los: 6 }));
  const c = film();
  let was = null, vel = null, jolt = 0;
  run(s, steer(s, [[0, -1, secs(9)]]), [c], { most: 4, each: (dt) => {
    assert.ok(c.cam.y >= -34 - 1e-9);
    assert.ok(onScreen(c.cam, 16 / 9, s.qb.x, s.qb.y, 0).y > -0.97);
    if (was !== null) {
      const u = (c.cam.y - was) / dt;
      if (vel !== null) jolt = Math.max(jolt, Math.abs(u - vel));
      vel = u;
    }
    was = c.cam.y;
  } });
  assert.ok(s.qb.y < -9);
  assert.ok(c.cam.y < s.los - v.SKY.back - 0.5, "it went back with him");
  assert.ok(jolt < 2, `eases to rest (${jolt})`);
  // Past the floor it tips down instead.
  s.qb.y = 20;
  const out = keepInFilm(s, c.ctx, { x: s.qb.x, y: s.qb.y - 12, z: 21, pitch: -0.54, fov: 50 }, s.qb.y - 13);
  assert.ok(Math.abs(out.y - (s.qb.y - 13)) < 1e-9 && out.pitch < -0.54);
  assert.ok(onScreen({ ...out, yaw: DOWNFIELD }, 16 / 9, s.qb.x, s.qb.y, 0).y > -ROOM.low - 0.01);
});

function taped(s, legs, end) {
  const go = steer(s, legs, end);
  const frames = [], flags = [];
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    go();
    step(s);
    record(s, frames);
    flags.push({ t: s.t, qbRunner: !!s.qbRunner, scramble: !!s.scramble });
  }
  assert.equal(s.phase, "dead");
  return { s, frames, flags, play: T.readPlay(s, frames) };
}
const RETREAT = taped(clear(snap()), [[0.3, -1, (s, u) => s.los - s.qb.y > 20 || u > 6]], "throw");
const ROAM = taped(clear(snap({ los: 80 })), [[1, 0, secs(1.4)], [-1, -0.2, secs(1.6)], [0.4, 1, secs(9)]]);

test("the replay film keeps him in the picture until the ball is gone", () => {
  for (const { play } of [RETREAT, ROAM]) {
    const span = freeSpan(play);
    assert.ok(span);
    for (const shape of [SHAPES[0], SHAPES[2], { ...SHAPES[0], calm: true }]) {
      const cam = bakeFilm(play, shape);
      for (let t = span.from; t <= span.to; t += 0.1) {
        const q = play.at(play.qb, t);
        assert.ok(inside(cam.at(t), shape, q.x, q.y, 1), `${play.kind} at ${t.toFixed(1)} s, aspect ${shape.aspect.toFixed(2)}`);
      }
    }
  }
});

test("the replay helmet counts the run from shortly before the line and turns gently", () => {
  const { s, play } = ROAM;
  assert.ok(s.crossedAt - s.scramble.t0 > 1.5, "he roamed before he ran");
  assert.ok(Math.abs(s.crossedAt - play.takeoff - FREE_TAPE.lead) < 0.05);
  const list = [1, 2];
  assert.equal(freeTakeoff({}, list), list);
  const cam = bakeHelmet(play, SHAPES[0]);
  let was = cam.at(0), vel = null, yaw = 0, jolt = 0;
  for (let t = 1 / 30; t <= play.len; t += 1 / 30) {
    const c = cam.at(t);
    assert.ok(finite(c));
    const u = [(c.x - was.x) * 30, (c.y - was.y) * 30];
    yaw = Math.max(yaw, Math.abs(v.angleDiff(was.yaw, c.yaw)) * 30);
    if (vel) jolt = Math.max(jolt, Math.hypot(u[0] - vel[0], u[1] - vel[1]));
    const q = play.at(play.qb, t);
    if (t < play.len - 0.5) assert.ok(Math.hypot(c.x - q.x, c.y - q.y) < 0.6);
    was = c;
    vel = u;
  }
  assert.ok(yaw < 2.2, `gentle (${yaw})`);
  assert.ok(jolt < 2.5, `smooth (${jolt})`);
});

test("the tape's state says when he left the pocket and when he ran", () => {
  const { s, frames, flags } = ROAM;
  flags.forEach((f, i) => {
    const ds = v.replayViewState(s, { phase: PHASES[frames[i][frames[i].length - 1]], t: f.t, fraction: 0 });
    if (ds.phase !== "live") return;
    assert.equal(!!ds.qbRunner, f.qbRunner);
    assert.equal(!!ds.scramble, f.scramble);
  });
});

test("the card says nothing of his eyes on the safety once he has run out of the pocket", () => {
  const s = snap(UNDER);
  s.free = ROAM.s.free;
  s.scramble = ROAM.s.scramble;
  const deep = s.offense.find((p) => DEEP_ROUTES.has(p.routeKey));
  const mid = s.defense[0];
  const w = { ...createEyesWatch(), mid, plays: true, target: deep.id, sep: 1, open: 1, onIt: { [deep.id]: 1 } };
  const thrown = { ...s, result: { kind: "incomplete" } };
  assert.ok(eyesLine(w, { ...thrown, scramble: null }, true), "still said after a step in the pocket");
  assert.ok(eyesLine(w, { ...thrown, free: undefined }, true), "and on snaps without free scrambling");
  assert.equal(eyesLine(w, thrown, true), null);
});
