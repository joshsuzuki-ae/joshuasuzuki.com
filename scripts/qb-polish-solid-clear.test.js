// The live camera settles once a tackle begins, having chosen its view
// before contact (qb/fp/js/camera/watch-clear.js, watch-ahead.js).
import test from "node:test";
import assert from "node:assert/strict";
import { command, createSnap, step } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { SNAP_OPTIONS } from "../qb/fp/js/options.js";
import * as v from "../qb/fp/js/view.js";
import { CLEARING, SETTLE, QUICK, createClearing, startClearing, stepClearing, settleRise } from "../qb/fp/js/camera/watch-clear.js";
import { createAhead, stepAhead, knows, knownTo, momentAt } from "../qb/fp/js/camera/watch-ahead.js";
import { createTrack, trackPlan, trackTo } from "../qb/fp/js/camera/track.js";
import { DT, camera, see, finite } from "./qb-camera-plays.js";

const man = (id, x, y, pos = "OL") => ({ id, x, y, vx: 0, vy: 0, pos });
const SPOT = { x: 20, y: 22 };
function field(others) {
  const qb = man("qb", 20, 10, "QB"), c = man("c", 20, 22, "WR");
  const s = { qb, t: 3, phase: "yac", offense: [qb, c, ...others], defense: [] };
  const o = createClearing();
  startClearing(o, 20, 10, 20, 10, c, 0);
  const go = (n, still, dt = DT, each = () => {}) => {
    for (let i = 0; i < n; i++) {
      stepClearing(o, s, c, still ? SPOT : null, still, 20, 10, 1.8, dt, false);
      each(o);
    }
  };
  return { s, o, go };
}

test("a lean under way at contact eases to a stop and never turns back", () => {
  const { s, o, go } = field([man("a", 20.25, 12.5)]);
  go(8, false);
  const from = o.k.x, dir = Math.sign(o.want - from);
  assert.ok(dir && Math.abs(o.k.v) > 0.5, "leaning at contact");
  // Somebody now stands where it was going.
  s.offense.push(man("b", 20 + dir * 0.9, 12.5), man("d", 20 + dir * 1.6, 12.6));
  let was = from;
  go(90, true, DT, () => {
    assert.ok((o.k.x - was) * dir >= -1e-9, "no turn back");
    was = o.k.x;
  });
  assert.ok(Math.abs(o.k.x - from) <= SETTLE.most + 1e-6, `carries on ${o.k.x - from}`);
  assert.ok(Math.abs(o.k.v) < 1e-6 && o.up === 0);
});

test("a rise under way at contact comes to rest within a short climb", () => {
  const { o, go } = field([0, 1, 2, 3, 4].map((i) => man(`m${i}`, 18.2 + i * 0.9, 12.2)));
  go(12, false);
  assert.ok(o.up > 0.35, "rises");
  const k = createTrack(1.8);
  k.a = 8;
  trackPlan(k, 1.8 + o.up, 0, 1, 3);
  for (let i = 0; i < 12; i++) trackTo(k, 1.8 + o.up, 0, 3, DT);
  const from = k.x;
  go(1, true);
  assert.ok(o.brake);
  settleRise(o, k, 1.8 + o.up);
  let was = from;
  for (let i = 0; i < 90; i++) {
    trackTo(k, 1.8 + o.up, 0, 3, DT);
    assert.ok(k.x >= was - 1e-9);
    was = k.x;
  }
  assert.ok(k.x - from > 0 && k.x - from <= SETTLE.climb + 1e-6, `climbs ${k.x - from}`);
  assert.equal(CLEARING.late, 0);
});

test("nothing moves on a held frame, and a runner who gets loose is followed again", () => {
  const { s, o, go } = field([]);
  go(10, false);
  s.offense.push(man("a", 20.25, 12.5));
  go(30, true);
  assert.equal(o.x, 20, "settled in the tackle");
  go(10, false);
  const held = [o.x, o.y, o.up, o.t];
  go(20, false, 0);
  go(20, true, 0);
  assert.deepEqual([o.x, o.y, o.up, o.t], held);
  go(80, false);
  assert.ok(o.x < 19.7, `leans again (${o.x})`);
});

test("a tackle right after the catch lets one modest move carry on, one way only", () => {
  const run = (others, wait, lead = 0) => {
    const { s, o, go } = field(others);
    const men = s.offense, c = men[1];
    const f = Float32Array.from(men.flatMap((p) => [p.x, p.y, 0]));
    Object.assign(o.ahead, { of: s, men, at: Array(40).fill(f), t0: s.t - wait, id: c.id, ci: 1, qi: 0, hit: s.t, over: true, tries: 1 });
    o.t = wait;
    go(lead, false);
    const from = o.k.x, z = createTrack(1.8);
    go(1, true);
    if (o.brake) settleRise(o, z, 1.8 + o.up);
    const dir = Math.sign(o.want - from), want = o.want;
    let was = o.k.x, high = z.x;
    go(90, true, DT, () => {
      trackTo(z, 1.8 + o.up, 0, 3, DT);
      assert.ok((o.k.x - was) * dir >= -1e-9 && z.x >= high - 1e-9, "one way only");
      assert.equal(o.want, want, "nothing else begins");
      was = o.k.x;
      high = z.x;
    });
    assert.ok(Math.abs(o.k.v) < 1e-6 && Math.abs(z.x - 1.8 - o.up) < 1e-6, "at rest");
    return { moved: Math.abs(o.k.x - from), up: o.up };
  };
  const one = [man("a", 20.25, 12.5)];
  for (const lead of [0, 6]) {
    const { moved } = run(one, 0, lead);
    assert.ok(moved > 0.2 && moved <= QUICK.lean + 1e-6, `leans ${moved}`);
  }
  const wall = run([0, 1, 2, 3, 4].map((i) => man(`m${i}`, 18.2 + i * 0.9, 12.2)), 0);
  assert.ok(wall.up > SETTLE.climb && wall.up <= QUICK.rise + 1e-6, `rises ${wall.up}`);
  assert.ok(run(one, 1, 6).moved <= SETTLE.most + 1e-6, "a later tackle settles as before");
});

// A catch with some run after it. `each` sees every step.
function carry(seed, each = () => {}) {
  const s = createSnap({ seed, knobs: KNOBS, auto: false, ballX: 26.67, dir: 1, formation: "gunDoubles", concept: "mesh", coverage: "cover2", los: 40, down: 1, togo: 10, ...SNAP_OPTIONS, playerEyes: true });
  command(s, { type: "set" });
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    command(s, { type: "hut" });
    step(s);
  }
  let done = false, t0 = null;
  for (let i = 0; i < 900 && s.phase !== "dead"; i++) {
    if (!done && s.t >= 1) done = command(s, { type: "throw", id: s.reads[1].id, throwType: "bullet" });
    step(s);
    if (s.phase === "yac" && t0 === null) t0 = s.t;
    each(s);
  }
  return { s, run: s.tackle && t0 !== null && s.result.kind === "complete" ? s.tackle.t0 - t0 : 0 };
}
const print = (s) => JSON.stringify([s.result, s.events, s.tackle && s.tackle.spot, [...s.offense, ...s.defense].map((p) => [p.x, p.y])]);

let found = null;
function pick() {
  if (found) return found;
  let seed = 11, plain = carry(seed);
  while (plain.run < 0.5 && seed < 30) plain = carry(++seed);
  return (found = { seed, plain });
}

test("the way ahead is known before contact and leaves the play as it was", () => {
  const { seed, plain } = pick();
  assert.ok(plain.run >= 0.5, "a catch with a run");
  const a = createAhead(), cam = camera();
  let early = false, z = null, climb = 0;
  const { s } = carry(seed, (s) => {
    const c = s.phase === "yac" ? s.byId[s.carrier] : null;
    if (s.phase === "air") stepAhead(a, s, null, s.ball.T - (s.t - s.ball.releaseT), DT);
    else if (c && !s.tackle) {
      stepAhead(a, s, c, 0, DT);
      if (knows(a, c)) {
        const f = momentAt(a, s.t);
        assert.ok(Math.hypot(f[a.ci * 3] - c.x, f[a.ci * 3 + 1] - c.y) < 0.4);
        if (knownTo(a) > a.hit) early = true;
      }
    }
    v.updateView(cam.view, s, see(cam.ctx, s), DT);
    v.cameraOf(cam.view, 0, cam.cam, cam.ctx.aspect);
    assert.ok(finite(cam.cam));
    if (s.tackle) {
      if (z === null) z = cam.view.z;
      climb = Math.max(climb, cam.view.z - z);
    }
  });
  assert.ok(early, "contact was foreseen");
  assert.ok(Math.abs(a.hit - s.tackle.t0) < 0.05);
  assert.equal(print(s), print(plain.s));
  assert.ok(climb < 0.6, `climbs ${climb} after contact`);
});

test("what a page hangs on a snap is left off the copy, and without a copy the view still chooses", () => {
  const { seed, plain } = pick();
  const a = createAhead(), b = createAhead(), o = createClearing();
  let knew = false, chose = false;
  const { s } = carry(seed, (s) => {
    const c = s.phase === "yac" ? s.byId[s.carrier] : null;
    if (s.phase !== "air" && !(c && !s.tackle)) return;
    const left = c ? 0 : s.ball.T - (s.t - s.ball.releaseT);
    s.callsAnalysisPromise ||= new Promise(() => {});
    s.hung = () => {};
    stepAhead(a, s, c, left, DT);
    if (c && knows(a, c)) knew = true;
    // (Nothing inside a man can be left off.)
    s.qb.hung = () => {};
    stepAhead(b, s, c, left, DT);
    if (c) {
      if (!o.on) startClearing(o, s.qb.x, s.qb.y, s.qb.x, s.qb.y, c, 0);
      stepClearing(o, s, c, null, false, s.qb.x, s.qb.y, 1.8, DT, false);
      if (o.ahead.off && o.wait > 0 && Number.isFinite(o.x + o.y + o.up)) chose = true;
    }
    delete s.qb.hung;
  });
  assert.ok(knew && !a.off);
  assert.ok(b.off && !b.sure && chose);
  assert.equal(print(s), print(plain.s));
});
