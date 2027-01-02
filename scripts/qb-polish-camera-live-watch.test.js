// The helmet camera after the throw (qb/fp/js/camera/watch.js, watch-follow.js).
import test from "node:test";
import assert from "node:assert/strict";
import { command } from "../qb/js/sim/engine.js";
import * as v from "../qb/fp/js/view.js";
import * as feel from "../qb/fp/js/camera/feel.js";
import { watch, OVER, overLimit } from "../qb/fp/js/camera/watch.js";
import { TURN, leaveFor } from "../qb/fp/js/camera/watch-turn.js";
import { LEAN } from "../qb/fp/js/camera/watch-sight.js";
import { CLEARING } from "../qb/fp/js/camera/watch-clear.js";
import { HOLD, createFollow, followOn, holdOf, restYaw, holdLens, holdPitch } from "../qb/fp/js/camera/watch-follow.js";
import { createTrack, trackTo } from "../qb/fp/js/camera/track.js";
import { bannerHold } from "../qb/fp/js/hud/live-words.js";
import { DT, snap, reads, play, camera, see, onScreen, finite } from "./qb-camera-plays.js";

import { PINS, pinnedAt } from "./qb-camera-pins.js";

// Throws to the surest or the shortest read, or as a pin says, looking at
// him as a player would.
function thrower(s, how, cams) {
  const rs = [...reads.get(s)].sort((a, b) => (how === "short" ? (a.air || 0) - (b.air || 0) : (b.comp || 0) - (a.comp || 0)));
  const r = Array.isArray(how) ? { id: how[2], idealT: pinnedAt(s, how[3]), type: how[4] } : rs[0];
  let done = false;
  return (st) => {
    if (done || st.phase !== "live") return;
    const p = st.byId[r.id];
    const want = Math.max(-1.3, Math.min(1.3, Math.atan2(p.y - st.qb.y, p.x - st.qb.x) - Math.PI / 2));
    for (const c of cams) if (st.t > 0.4) c.ctx.look.yaw += (want - c.ctx.look.yaw) * 0.08;
    command(st, { type: "look", id: r.id });
    if (st.t >= r.idealT) {
      done = true;
      command(st, { type: "throw", id: r.id, throwType: r.type || "bullet" });
    }
  };
}
const KIT = { aim: false, keep: false, wider: 1, may: true, riseFull: 0, hold: 2.5, down: 0.7, yawRate: 0, base: null };

test("a short catch is seen from his eyes and a middling one from higher when blocked", () => {
  assert.equal(overLimit(5), 0);
  assert.equal(overLimit(12), 0);
  assert.ok(overLimit(20) > 0.5 && overLimit(20) < OVER.most);
  assert.ok(OVER.most <= 1.2);
  const s = snap("2027-01-07", "mcvay");
  const c = camera();
  let top = 0, early = 0, off = 0, flown = 0;
  play(s, [c], {
    act: thrower(s, "short", [c]),
    each(st) {
      if (st.phase === "live") return;
      top = Math.max(top, c.view.z - 1.8);
      if (st.phase === "air" && st.t - st.throwInfo.t < 0.25) early = Math.max(early, c.view.z - 1.8);
      off = Math.max(off, Math.hypot(c.view.x - c.ctx.eye[0], c.view.y - c.ctx.eye[1]));
      if (st.phase === "air") flown = off;
    },
  });
  assert.ok(early < 0.1, `no quick rise (${early})`);
  assert.ok(top <= OVER.most + 1e-6, `rises ${top}`);
  assert.ok(flown <= LEAN.reach + 0.01, `leans ${flown} in flight`);
  // (After the catch the lean is chosen for the tackle ahead.)
  assert.ok(off <= CLEARING.lean + 0.01, `leans ${off}`);
});

test("the follow takes up a runner's pace gradually and keeps him in the picture", () => {
  const room = 0.8;
  assert.ok(Math.abs(leaveFor(1, 0.5, 0.5, room)) <= TURN.far * room + 1e-9);
  assert.equal(leaveFor(1, 2, 2, room), 0);
  const o = createFollow();
  let yaw = 0, early = 0, worst = 0;
  for (let i = 0; i < 240; i++) {
    yaw += 0.4 * DT;
    followOn(o, yaw, 0.4, room, DT);
    if (i < 30) early = Math.max(early, o.rate);
    worst = Math.max(worst, Math.abs(yaw - o.aim));
  }
  assert.ok(early < 0.36, `eases in (${early})`);
  assert.ok(worst < 0.4 * room, `stays near the middle (${worst})`);
  assert.ok(Math.abs(o.rate - 0.4) < 0.08, "then keeps pace");
});

test("at the whistle the head pulls up without swinging back", () => {
  for (const [speed, off] of [[0.45, 0.04], [0.45, -0.03], [-0.6, -0.1], [1.2, 0], [0, 0.05], [0.2, 0.2]]) {
    const k = createTrack(1);
    k.v = k.gv = speed;
    const to = restYaw(k, 1 + off, 0.8, null);
    let was = k.x, up = 0, down = 0;
    for (let i = 0; i < 120; i++) {
      const x = trackTo(k, to, 0, 6, DT, 4);
      if (x > was) up += x - was;
      else down += was - x;
      was = x;
    }
    assert.ok(Math.min(up, down) < 0.005, `no swing back from ${speed}, ${off} (${Math.min(up, down)})`);
    assert.ok(Math.abs(k.v) < 0.01, "at rest");
    assert.ok(Math.abs(k.x - (1 + off)) <= 0.25 * 0.8 + 1e-6);
  }
  // A quick turn on an upright screen pulls up near him.
  const k = createTrack(1);
  k.v = k.gv = -0.7;
  const to = restYaw(k, 0.92, 0.47, null);
  assert.ok(0.92 - to <= 0.12 * 0.47 + 1e-6, `stops ${0.92 - to} past him`);
});

test("a completion is followed calmly and comes to rest on the man", () => {
  for (const aspect of [16 / 9, 390 / 844]) {
    const s = snap("2026-12-28", "shanahan");
    const c = camera("helmet", { aspect });
    let n = 0, turn = 0, was = null, up = 0, down = 0;
    play(s, [c], {
      after: 110,
      act: thrower(s, "best", [c]),
      each(st) {
        if (st.phase === "yac" && n++ < 30) turn = Math.max(turn, Math.abs(c.view.yawRate));
        if (st.phase === "dead" && was !== null) {
          const d = v.angleDiff(was, c.view.yaw);
          if (d > 0) up += d;
          else down -= d;
        }
        was = c.view.yaw;
      },
    });
    assert.ok(n > 0, "the ball was caught");
    // (A lean for the tackle ahead may begin at the catch, which shows sooner on an upright screen.)
    assert.ok(turn < (aspect < 1 ? 0.45 : 0.35), `turns at ${turn} rad/s after the catch`);
    assert.ok(Math.min(up, down) < 0.005, `no swing back (${Math.min(up, down)})`);
    const man = s.byId[s.carrier];
    const p = onScreen(c.cam, aspect, man.x, man.y, 1.15);
    assert.ok(Math.abs(p.x) < 0.35 && Math.abs(p.y) < 0.5, `rests on him (${p.x}, ${p.y})`);
  }
});

test("a catch right beside him keeps the man's feet in the picture", () => {
  const s = snap(...PINS.watchNear);
  const c = camera();
  let n = 0, cut = 0;
  play(s, [c], {
    act: thrower(s, PINS.watchNear, [c]),
    each(st) {
      if (st.phase !== "yac") return;
      const man = st.byId[st.carrier];
      n++;
      if (onScreen(c.cam, c.ctx.aspect, man.x, man.y, 0.1).y < -1) cut++;
    },
  });
  assert.ok(n > 10 && cut <= 14, `feet cut in ${cut} of ${n} frames`);
});

test("under a banner the view settles on the scorer and eases in through the hold", () => {
  assert.equal(HOLD.td, bannerHold("Touchdown", 0));
  assert.equal(HOLD.int, bannerHold("Picked", 0));
  assert.equal(holdOf({ result: { kind: "complete", td: true } }).kind, "td");
  assert.equal(holdOf({ result: { kind: "int" } }).kind, "int");
  assert.equal(holdOf({ result: { kind: "complete" } }), null);
  const td = holdOf({ result: { kind: "complete", td: true } });
  assert.ok(holdLens(td, 45, 30, false) < 45);
  assert.equal(holdLens(td, 45, 30, true), 45);
  for (const far of [6, 12, 25, 60]) {
    const t = Math.tan((45 * Math.PI) / 360);
    const pitch = holdPitch(-0.05, 2.8, far, t, 1.15);
    assert.ok(Math.tan(Math.atan2(2.3 - 2.8, far) - pitch) / t <= HOLD.under + 1e-6, `head clear of the banner at ${far} yd`);
  }

  const s = snap(...PINS.watchScore);
  const c = camera(), calm = camera("helmet", { calm: true });
  const seen = [], still = [];
  play(s, [c, calm], {
    after: 96,
    act: thrower(s, PINS.watchScore, [c, calm]),
    each(st) {
      if (st.phase !== "dead") return;
      c.ctx.lift = 0.6;
      seen.push(c.view.fov);
      still.push(calm.view.fov);
      assert.ok(c.view.z - 1.8 <= 1.5 + 1e-6);
    },
  });
  assert.ok(s.result.td, "a touchdown");
  assert.ok(seen[95] < seen[0] - 2, `eases in (${seen[0]} to ${seen[95]})`);
  assert.ok(seen[80] < seen[60] - 0.2, "still moving late in the hold");
  for (let i = 1; i < seen.length; i++) assert.ok(seen[i] <= seen[i - 1] + 1e-6, "one way only");
  assert.ok(Math.abs(still[95] - still[60]) < 0.1, `reduced motion holds still (${still[60]} to ${still[95]})`);
  const man = s.byId[s.carrier];
  const head = onScreen(c.cam, 16 / 9, man.x, man.y, 2.1), feet = onScreen(c.cam, 16 / 9, man.x, man.y, 0.1);
  assert.ok(Math.abs(head.x) < 0.1 && head.y < HOLD.under && feet.y > -0.6, `seated under the banner (${head.y}, ${feet.y})`);
});

test("a gap behind his eyes closes; sacks, scrambles and a man on the ground are left alone", () => {
  const s = snap("2027-01-25", "johnson");
  const c = camera();
  play(s, [c], { after: 1, act: thrower(s, "best", [c]) });
  const ctx = see(c.ctx, s);
  const g = { x: s.qb.x, y: s.qb.y, z: 1.8 };
  const live = { ...s, phase: "yac", result: null };
  const f = feel.createFeel();
  const view = { ...c.view, x: g.x, y: g.y - 1, z: 1.8 };
  assert.equal(watch(f, view, live, ctx, g, DT, false, KIT), true);
  assert.ok(view.y < g.y - 0.9, "starts from where it was");
  for (let i = 0; i < 120; i++) watch(f, view, live, ctx, g, DT, false, KIT);
  assert.ok(finite(view) && Math.abs(view.y - g.y) < 1e-9, "and ends over his eyes");

  for (const kind of ["sack", "scramble"]) assert.equal(watch(feel.createFeel(), { ...view }, { ...s, result: { kind } }, ctx, g, DT, false, KIT), false);
  assert.equal(watch(feel.createFeel(), { ...view }, s, { ...ctx, eye: [g.x, g.y, 0.8], head: [0, 1, 0] }, g, DT, false, KIT), false);
  const low = feel.createFeel(), flat = { ...view, z: 1.8 };
  for (let i = 0; i < 60; i++) watch(low, flat, live, ctx, g, DT, false, { ...KIT, may: false });
  assert.ok(Math.abs(flat.z - 1.8) < 1e-6, "no rise when it may not");
});
