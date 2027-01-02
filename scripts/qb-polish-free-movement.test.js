// The quarterback's own movement under setup.freeScramble
// (qb/js/sim/free-scramble.js and updateQb in qb/js/sim/engine.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, DT } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { CONCEPTS, DROPS, dropFor } from "../qb/js/sim/offense.js";
import { FIELD_WIDTH, END_LINE_OWN } from "../qb/js/sim/field.js";
import { angleDiff } from "../qb/js/sim/geom.js";
import { SOLID } from "../qb/js/sim/solid.js";
import { FREE, freeOn, freeFrom, freeReady, startFree, freeMove, freeBrake, freeTrack, freePulls } from "../qb/js/sim/free-scramble.js";

const UP = Math.PI / 2;

function snap(more = {}, { rush = false, pull = true } = {}) {
  const s = createSnap({ seed: 42, knobs: KNOBS, los: 50, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "verts", kill: "smash", coverage: "cover3", auto: true, scramble: true, freeScramble: true, ...more });
  command(s, { type: "snap" });
  if (!rush) {
    for (const d of s.defense) d.down = 99;
    s.rushers = [];
  }
  // Nobody steered, he would hitch about the pocket after the drop.
  s.hitchN = 1e9;
  if (pull && s.drop.rpo && !s.drop.run) command(s, { type: "pull" });
  return s;
}
const speed = (s) => Math.hypot(s.qb.vx, s.qb.vy);
const steer = (s, x, y, pace) => command(s, pace === undefined ? { type: "move", x, y, manual: true } : { type: "move", x, y, manual: true, pace });
function wait(s, sec, until = () => false) {
  for (let i = 0; i < Math.round(sec / DT) && s.phase === "live" && !until(s); i++) step(s);
  return s;
}
function go(s, x, y, sec, pace, until) {
  steer(s, x, y, pace);
  return wait(s, sec, until);
}
const stop = (s, sec = 1) => go(s, 0, 0, sec);
const at = (s) => ({ x: s.qb.x, y: s.qb.y });
const far = (s, o) => Math.hypot(s.qb.x - o.x, s.qb.y - o.y);
const within = (v, lo, hi, what) => assert.ok(v >= lo && v <= hi, `${what}: ${v} not in ${lo}..${hi}`);
// Whether he has run into a body since `t`.
const bumped = (s, t = 0) => (s.bumps || []).some((b) => (b.a === s.qb.id || b.b === s.qb.id) && b.t0 >= t);
// The same checks on the engine without solid bodies.
function unsolid(fn) {
  const was = SOLID.on;
  SOLID.on = false;
  try {
    return fn();
  } finally {
    SOLID.on = was;
  }
}

// At rest at the top of the drop. `room` moves him deep with space all round.
function set(more, room = false) {
  const s = snap(more);
  wait(s, s.drop.setTime + 0.4);
  s.qb.vx = s.qb.vy = 0;
  if (room) {
    s.qb.y = s.los - 30;
    s.setPoint = at(s);
  }
  return s;
}
function ramp(s, x, y, pace) {
  steer(s, x, y, pace);
  const v = [];
  for (let i = 0; i < 120; i++) {
    step(s);
    v.push(speed(s));
  }
  const top = v[v.length - 1];
  return { top, t90: (v.findIndex((w) => w >= 0.9 * top) + 1) * DT };
}

// One call for every drop in the playbook.
const CALLS = new Map();
for (const concept of Object.keys(CONCEPTS)) {
  for (const formation of ["gunDoubles", "ucDoubles"]) {
    const key = dropFor(concept, formation);
    if (!CALLS.has(key)) CALLS.set(key, { concept, formation });
  }
}
const passDrops = [...CALLS].filter(([k]) => !DROPS[k].run && !DROPS[k].option);

test("nothing changes until he is steered", () => {
  const trace = (free) => {
    const s = snap({ freeScramble: free }, { rush: true });
    wait(s, 1.5);
    command(s, { type: "escape", dir: 1 });
    wait(s, 1);
    assert.equal(s.free, undefined);
    return [s.qb.x, s.qb.y, s.qb.facing, s.phase, JSON.stringify(s.scramble)];
  };
  assert.deepEqual(trace(true), trace(false));
  assert.equal(freeOn(snap({ scramble: false })), false);
  // A press let go before control opens leaves no trace.
  const s = snap();
  go(s, 1, 0, 0.1);
  stop(s, 0.5);
  assert.equal(s.free, undefined);
  assert.equal(s.steered, undefined);
});

test("speed, build-up and direction", () => {
  const fwd = ramp(set({}, true), 0, 1);
  within(fwd.top, 7.3, 7.6, "forward");
  within(fwd.t90, 0.75, 1.0, "t90");
  const side = ramp(set({}, true), 1, 0);
  within(side.top, 6.95, 7.25, "sideways");
  const back = ramp(set({}, true), 0, -1);
  within(back.top, 5.65, 5.95, "back");
});

test("without a pace it is a key that builds; with one, a stick that applies at once", () => {
  const key = go(set({}, true), 1, 0, 0.15);
  assert.equal(key.free.effort, 0);
  within(speed(key), 2.9, 3.0, "a key's first moments");
  go(key, 1, 0, 0.15);
  within(key.free.effort, 0.3, 0.7, "building");
  go(key, 1, 0, 0.2);
  assert.equal(key.free.effort, 1);
  for (const pace of [0.25, 0.5, 1]) {
    const s = go(set({}, true), 1, 0, DT, pace);
    assert.equal(s.free.effort, pace);
  }
  within(ramp(set({}, true), 1, 0, 1).t90, 0.6, 0.85, "stick t90");
  // Off schedule a key starts again at once.
  const o = stop(go(set({}, true), 1, 0, 1.3), 0.8);
  assert.ok(o.scramble);
  go(o, 1, 0, 0.15);
  assert.equal(o.free.effort, 1);
});

test("a tap is a pocket step, and taps in a row stay steps", () => {
  for (const sec of [0.05, 0.1, 0.15]) {
    for (const [x, y] of [[1, 0], [0, 1], [0, -1]]) {
      const s = set();
      const o = at(s);
      go(s, x, y, sec);
      assert.equal(s.free.gait, "step");
      stop(s);
      within(far(s, o), 0.6, 0.8, `tap ${sec} s toward ${x},${y}`);
      assert.equal(s.free.gait, "set");
      assert.equal(s.free.runAt, null);
      assert.equal(s.platform, "set");
      assert.ok(!s.scramble);
    }
  }
  const long = set();
  const from = at(long);
  stop(go(long, 1, 0, 0.2));
  within(far(long, from), 0.8, 1.1, "a 0.2 s tap");
  const s = set();
  for (let i = 0; i < 4; i++) {
    go(s, i % 2 ? -1 : 1, 0, 0.13);
    stop(s, 0.08);
  }
  assert.equal(s.free.runAt, null);
});

test("analog pace runs from a step to a full scramble", () => {
  const tops = [0, 0.5, 1].map((p) => ramp(set({}, true), 1, 0, p).top);
  within(tops[0], 2.7, 3.3, "light push");
  assert.ok(tops[1] > tops[0] + 1 && tops[2] > tops[1] + 1, tops.join());
  const s = go(set(), 1, 0, 0.7, 1);
  assert.equal(s.free.gait, "run");
  assert.ok(s.free.effort > 0.95 && s.free.runAt > s.free.since);
  within(s.free.held, 0.65, 0.75, "held");
  go(s, 1, 0, 0.6, 0);
  within(speed(s), 2.7, 3.3, "eased off");
  assert.equal(s.free.gait, "step");
});

test("braking takes a stride or two and cuts cost speed", () => {
  let s = go(set({}, true), 1, 0, 1.5);
  let o = at(s);
  stop(s, 0.7);
  assert.equal(speed(s), 0);
  within(far(s, o), 1.6, 2.5, "stopping distance");

  s = go(set({}, true), 1, 0, 1.5);
  o = at(s);
  const v0 = speed(s);
  let low = v0;
  go(s, 0, 1, 0.9, undefined, (q) => ((low = Math.min(low, speed(q))), false));
  within(low / v0, 0.6, 0.8, "kept through a right angle");
  within(s.qb.x - o.x, 0, 1.8, "drift");
  assert.ok(s.qb.vy > 6.5, `out of the cut at ${s.qb.vy}`);

  // A reversal, with the gap a keyboard leaves between keys.
  s = go(set({}, true), 1, 0, 1.5);
  o = at(s);
  stop(s, 0.08);
  go(s, -1, 0, 1.2);
  assert.ok(s.qb.vx < -6.3, `reversed at ${s.qb.vx}`);
});

test("a runner has his full speed, across the line or tucked", () => {
  const s = go(set(), 0, 1, 3, undefined, (q) => q.qbRunner);
  assert.ok(s.qbRunner && s.scramble && s.crossedAt !== undefined);
  go(s, 0, 1, 0.3);
  within(speed(s), 7.95, 8.05, "across the line");
  const t = set({}, true);
  go(t, 1, 0, 0.1);
  stop(t, 0.3);
  assert.ok(command(t, { type: "run" }));
  go(t, 0, 1, 1.6);
  assert.ok(t.scramble, "a tuck takes the play off schedule");
  within(speed(t), 7.95, 8.05, "tucked");
  go(t, 0, -1, 1.9, 0);
  within(speed(t), 7.95, 8.05, "any push runs as a runner");
});

const deg = (a) => [Math.cos((a * Math.PI) / 180), Math.sin((a * Math.PI) / 180)];

test("the line is crossed on purpose", () => {
  // Letting go just short of it.
  for (const short of [1, 0.5, 0.1, -0.1]) {
    const s = go(set(), 0, 1, 3, undefined, (q) => q.qb.y > q.los - short);
    // A full stride can land him just past the hold before he lets go.
    const most = Math.max(s.los + 0.21, s.qb.y + 0.01);
    stop(s);
    assert.ok(!s.qbRunner && s.qb.y <= most, `let go ${short} short`);
  }
  // A shallow angle slides along behind it, on a stick or a key.
  for (const pace of [1, undefined]) {
    const s = set();
    s.qb.x -= 4;
    go(s, 1, 0, 0.1, pace);
    s.qb.y = s.los - 2;
    go(s, ...deg(22.5), 1.2, pace);
    assert.ok(!s.qbRunner);
    within(s.qb.y - s.los, -0.9, -0.4, "slides behind the line");
    assert.ok(s.qb.vx > 6);
  }
  // Turning shallow at full speed toward it.
  let s = go(set(), 0, 1, 3, 1, (q) => q.qb.y > q.los - 0.8);
  go(s, ...deg(22.5), 0.8, 1);
  assert.ok(!s.qbRunner);
  // A light push stops short; a firm one goes through.
  for (const pace of [0, 0.25]) {
    s = set();
    go(s, 0, 1, DT, pace);
    s.qb.y = s.los - 2;
    go(s, 0, 1, 1.5, pace);
    assert.ok(!s.qbRunner);
    within(s.qb.y - s.los, -0.9, -0.5, `push ${pace}`);
    go(s, 0, 1, 1, 0.5);
    assert.ok(s.qbRunner);
  }
  // A committed run meets no wall.
  for (const [x, y] of [[0, 1], [1, 1], deg(30)]) {
    s = set();
    s.qb.x -= 12;
    go(s, x, y, DT);
    s.qb.y = s.los - 3;
    let last = 0;
    let slowed = false;
    go(s, x, y, 2, undefined, (q) => {
      if (speed(q) < last - 0.01) slowed = true;
      last = speed(q);
      return q.qbRunner;
    });
    assert.ok(s.qbRunner && !slowed, `through at ${x},${y}`);
  }
});

// Press throw at the man furthest from where he looks, so that it waits.
function queue(s) {
  const off = (r) => Math.abs(angleDiff(s.qbEyes.angle, Math.atan2(r.y - s.qb.y, r.x - s.qb.x)));
  const r = s.receivers.filter((q) => q.y > s.los - 3).sort((a, b) => off(b) - off(a))[0];
  s.qbEyes.angle = Math.atan2(r.y - s.qb.y, r.x - s.qb.x) + (r.x > s.qb.x ? 2 : -2);
  assert.ok(command(s, { type: "throw", id: r.id, throwType: "bullet" }));
  assert.ok(s.throwQueue);
}
function held(s) {
  let ticks = 0;
  wait(s, 1, (q) => {
    if (!q.throwQueue) return true;
    ticks++;
    assert.ok(q.qb.y <= q.los + 0.2 + 1e-6 && !q.qbRunner, `held at ${q.qb.y - q.los}`);
    return false;
  });
  assert.ok(s.throwInfo, "the ball came out");
  assert.ok(!s.qbRunner);
  return ticks;
}

test("a queued throw holds him behind the line", () => {
  // (A tick at full speed covers 0.12 yd, so past the line start on the mark itself.)
  const charging = (x, y, short) => {
    const s = go(set({ playerEyes: true }), x, y, 3, 1, (q) => q.qb.y > q.los - short);
    if (short < 0) s.qb.y = s.los - short;
    return s;
  };
  for (const short of [0.8, 0.3, 0, -0.1]) {
    const s = charging(0, 1, short);
    queue(s);
    assert.ok(held(s) > 5);
  }
  // Sideways he goes on.
  let s = charging(1, 1, 0);
  queue(s);
  const x = s.qb.x;
  wait(s, 0.1);
  assert.ok(s.throwQueue && s.qb.vx > 4 && s.qb.x > x + 0.4);
  held(s);
  // Letting go, and tucked.
  s = charging(0, 1, 0);
  queue(s);
  steer(s, 0, 0);
  held(s);
  s = charging(0, 1, 0.5);
  command(s, { type: "run" });
  queue(s);
  held(s);
  // Driven on its own.
  s = charging(0, 1, 0);
  queue(s);
  s.qb.y = s.los + 0.15;
  freeMove(s, { x: 0, y: 1, manual: true }, DT);
  assert.ok(s.qb.y + s.qb.vy * DT <= s.los + 0.2 + 1e-6);
  s.qb.vy = 7;
  freeBrake(s, DT);
  assert.ok(s.qb.y + s.qb.vy * DT <= s.los + 0.2 + 1e-6);
});

test("steering held through an RPO's mesh pulls the ball", () => {
  for (const key of ["rpo", "shovel"]) {
    const call = CALLS.get(key);
    let s = snap(call, { pull: false });
    // This snap's mesh, which comes later than the table's.
    const mesh = s.drop.mesh;
    wait(s, 0.2);
    assert.ok(!freePulls(s));
    // Let go before the window: handed off.
    go(s, 1, 0, 0.03);
    stop(s, mesh + 0.5);
    assert.equal(s.result.kind, "run");
    assert.equal(s.steered, undefined);

    s = snap(call, { pull: false });
    wait(s, 0.3);
    assert.ok(freePulls(s) && !freeReady(s));
    go(s, 1, 0, 0.1);
    assert.ok(s.pullRequested && !s.free);
    stop(s, mesh);
    assert.ok(s.qbPulled && s.phase === "live" && !freePulls(s));
    assert.equal(s.free, undefined);

    // Held on, he goes once the mesh is over.
    s = snap(call, { pull: false });
    wait(s, 0.3);
    go(s, 1, 0, mesh + 0.3);
    assert.ok(s.qbPulled && s.free && s.qb.vx > 5, `${key} at ${s.qb.vx}`);

    s = snap({ ...call, freeScramble: false }, { pull: false });
    wait(s, 0.3);
    assert.ok(!freePulls(s));
    go(s, 1, 0, mesh + 0.5);
    assert.equal(s.result.kind, "run");
  }
  const s = snap(CALLS.get("handoff"));
  wait(s, 0.3);
  assert.ok(!freePulls(s));
});

test("every drop is covered and control opens on time", () => {
  assert.deepEqual([...CALLS.keys()].sort(), Object.keys(DROPS).sort());
  for (const [key, call] of passDrops) {
    const s = snap(call);
    assert.equal(s.dropKey, key);
    const from = freeFrom(s);
    const d = s.drop;
    // Once the snap has reached him.
    const caught = s.clock ? s.clock.snap : 0.25;
    within(from, Math.max(caught, d.fake || 0, d.mesh || 0), Math.max(caught + 0.4, d.fake || 0, d.mesh || 0) + 0.05, key);
    steer(s, 1, 0);
    wait(s, 3, (q) => !!q.free);
    within(s.free.since, from, from + 0.05, `${key} opens`);
    assert.ok(!s.blind, key);
  }
});

test("a tap in any drop shifts it and lets it finish", () => {
  for (const [key, call] of passDrops) {
    const plain = snap(call);
    const end = Math.max(plain.drop.setTime, freeFrom(plain)) + 0.6;
    wait(plain, 5, (q) => q.t >= end);
    const u = snap(call);
    wait(u, 3, freeReady);
    go(u, 1, 0, 0.12);
    go(u, 0, 0, 5, undefined, (q) => q.t >= end);
    // Left alone after pulling an RPO he gives a step in the pocket, as
    // other drops hitch about it. A tap takes his feet over, so that step
    // is left out of the depth the drop ended at.
    const gave = plain.rpoRun && plain.rpoRun.settle ? plain.rpoRun.settle.dy : 0;
    within(u.qb.y - (plain.qb.y - gave), -0.15, 0.15, `${key} depth`);
    within(u.qb.x - plain.qb.x, 0.55, 1.2, `${key} shift`);
    within(u.setPoint.y - plain.setPoint.y, -0.05, 0.05, `${key} setPoint`);
    assert.deepEqual(u.beats, plain.beats);
    assert.ok(!u.scramble && u.qbSet, key);
    assert.ok(u.qbDrift < 0.05, key);
    assert.equal(u.free.runAt, null, key);
  }
});

test("only a committed run ends the drop", () => {
  const dropping = () => wait(snap({ formation: "ucDoubles" }), 3, freeReady);
  // A key ends it once its effort reaches a half.
  let s = go(dropping(), 1, 0, 0.22);
  assert.ok(s.free.ride && !s.qbSet);
  assert.equal(s.free.gait, "step");
  assert.ok(s.free.go && s.free.carry.vx > 3 && Math.abs(s.free.carry.vy) < 1e-9);
  const t0 = s.free.since;
  go(s, 1, 0, 1, undefined, (q) => q.qbSet);
  within(s.t - t0, 0.24, 0.32, "a held key breaks out");
  go(s, 1, 0, 2, undefined, (q) => !!q.scramble);
  within(s.decidedAt - t0, -0.05, 0.1, "committed when the key went down");
  // A firm stick at once.
  s = go(dropping(), 1, 0, DT, 1);
  assert.ok(s.qbSet && !s.free.ride);
  // A light one never does.
  s = go(dropping(), 1, 0, 3, 0, (q) => q.qbSet);
  within(s.t - s.drop.setTime, 0, 0.05, "stepped through the whole drop");
  within(s.qb.x - s.ballX, FREE.rideMax - 0.1, FREE.rideMax + 0.2, "shift");
});

// Drops with time left in them when control opens, from under center where they can be.
const under = (key) => ({ ...CALLS.get(key), formation: "ucDoubles" });
const longDrops = passDrops.map(([key, call]) => [key, dropFor(call.concept, "ucDoubles") === key ? under(key) : call]).filter(([, call]) => {
  const s = snap(call);
  return s.drop.setTime - freeFrom(s) > 0.5;
});
const opened = (call) => wait(snap(call), 3, freeReady);
const rested = new Map();
function rest(call) {
  const id = `${call.concept}/${call.formation}`;
  if (!rested.has(id)) {
    const s = snap(call);
    wait(s, 5, (q) => q.t >= q.drop.setTime + (q.drop.boot ? 1 : 1.6));
    rested.set(id, { ...at(s), t: s.t, drift: s.qbDrift });
  }
  return rested.get(id);
}
const until = (s, t) => wait(s, 5, (q) => q.t >= t - 1e-6);

test("light stepping shifts any drop only so far, least forward", () => {
  assert.ok(longDrops.length >= 8);
  assert.ok(FREE.rideMax <= 1.1 && FREE.rideUp < FREE.rideMax);
  for (const [key, call] of longDrops) {
    for (const [x, y, pace] of [[1, 0, 0], [-1, 0, 0.25], [0, 1, 0], [0, -1, 0.4]]) {
      const s = opened(call);
      const what = `${key} ${x},${y}`;
      steer(s, x, y, pace);
      let most = 0;
      while (s.t < s.drop.setTime - 0.05) {
        step(s);
        assert.ok(s.free.ride && !s.qbSet && s.free.broke === null, what);
        const r = s.free.ride;
        most = Math.max(most, r.ox * x + r.oy * y);
      }
      const cap = y > 0 ? FREE.rideUp : FREE.rideMax;
      within(most, Math.min(0.4, cap * 0.6), cap + 1e-6, what);
      assert.equal(s.free.abandoned, null, what);
    }
  }
});

test("a brief breakout let go in the pocket takes the drop up again", () => {
  const moves = [[1, 0, DT, 1], [-1, 0, 0.2, 1], [0, 1, 0.05, 1], [0, 1, 0.15, 1], [1, 0, 0.3], [0, -1, 0.1, 0.5]];
  for (const [key, call] of longDrops) {
    const end = rest(call);
    for (const [x, y, sec, pace] of moves) {
      const s = opened(call);
      const what = `${key} ${x},${y} ${sec}s`;
      go(s, x, y, sec, pace);
      assert.ok(s.free.abandoned && !s.free.ride, `${what} broke out`);
      stop(s, DT);
      assert.ok(s.free.ride, `${what} resumed`);
      assert.equal(s.free.abandoned, null, what);
      assert.equal(s.free.broke, null, what);
      until(s, end.t);
      within(s.qb.y - end.y, -FREE.rideMax - 0.15, 0.25, `${what} depth`);
      within(Math.abs(s.qb.x - end.x), 0, FREE.rideMax + 0.3, `${what} shift`);
      assert.ok(s.qbSet && !s.scramble, what);
      assert.equal(s.free.abandoned, null, what);
      if (s.drop.boot) assert.ok(s.free.ride && !s.bootPlanted && s.qb.vx * s.bootSide > 2, `${what} rolls on`);
      else assert.ok(!s.free.ride && s.platform === "set" && s.qbDrift < end.drift + 0.3, `${what} set`);
    }
  }
  // Easing off to a light push lets go too, and the push adds no more shift.
  const s = opened({ formation: "ucDoubles" });
  go(s, 1, 0, 0.1, 0);
  go(s, 1, 0, 0.05, 1);
  go(s, 1, 0, 3, 0, (q) => q.t >= q.drop.setTime);
  within(s.qb.x - s.ballX, 0.5, FREE.rideMax + 0.15, "shift after a blip");
  assert.equal(s.free.abandoned, null);
  // Let go just after the drop would have ended, he still gets there.
  const late = opened(CALLS.get("uc3"));
  until(late, late.drop.setTime - 0.1);
  go(late, 1, 0, 0.2, 1);
  stop(late, 1.5);
  assert.equal(late.free.abandoned, null);
  within(late.qb.y - rest(CALLS.get("uc3")).y, -0.3, 0.3, "late depth");
});

test("taking the drop up again turns him round no harder than a first step", () => {
  let n = 0;
  for (const [key, call] of longDrops) {
    for (const [x, y, sec, pace] of [[1, 0, 0.25, 1], [0, 1, 0.15, 1], [-0.7, 0.7, 0.2, 1], [0.6, -0.8, 0.25, 1], [-1, 0, 0.4], [0, 1, 0.35]]) {
      const s = go(opened(call), x, y, sec, pace);
      const what = `${key} ${x},${y} ${sec}s`;
      const broke = s.free.broke;
      steer(s, 0, 0);
      let most = 0;
      for (let i = 0; i < 150 && s.phase === "live"; i++) {
        const { vx, vy } = s.qb;
        step(s);
        if (i === 0 && !s.free.ride) break;
        most = Math.max(most, Math.hypot(s.qb.vx - vx, s.qb.vy - vy));
        assert.ok(speed(s) <= Math.max(s.qb.attrs.speed, FREE.regain) + 1e-6, `${what} at ${speed(s)}`);
        if (!s.free.ride || !s.free.ride.lag) break;
      }
      if (s.free.firstBroke === undefined) continue;
      n++;
      assert.equal(s.free.firstBroke, broke, what);
      assert.ok(most <= FREE.regainPlant * DT + 1e-6 && most < FREE.push, `${what} changed ${most} yd/s in a tick`);
    }
  }
  assert.ok(n >= 30, `${n} drops resumed`);
});

test("breaking out of the drop sheds its backward pace over a few ticks", () => {
  const s = opened({ formation: "ucDoubles" });
  wait(s, 0.3);
  const v0 = s.qb.vy;
  assert.ok(v0 < -3.5, `dropping at ${v0}`);
  go(s, 1, 0, DT, 1);
  assert.ok(s.free.broke !== null && s.qb.vx >= FREE.push - 1e-6, "goes his way at once");
  assert.equal(s.free.own.vy, 0);
  let was = v0;
  let ticks = 0;
  while (s.qb.vy < 0 && ticks < 30) {
    assert.ok(s.qb.vy - was <= -v0 / 5, `lost ${s.qb.vy - was} yd/s in a tick`);
    was = s.qb.vy;
    step(s);
    ticks++;
  }
  within(ticks * DT, 0.18, 0.35, "seconds to shed it");
  assert.equal(s.qb.vy, 0);
});

test("a sustained breakout leaves the drop at once and for good", () => {
  for (const [key, call] of longDrops) {
    const end = rest(call);
    const s = opened(call);
    const t0 = s.t;
    const y0 = s.qb.y;
    go(s, 1, 0, DT, 1);
    assert.ok(!s.free.ride && s.free.own.vx >= FREE.push - 1e-6, `${key} at once`);
    assert.deepEqual(Object.keys(s.free.abandoned).sort(), ["short", "t"]);
    const gone = { ...s.free.abandoned };
    within(gone.t - t0, -1e-6, DT + 1e-6, `${key} t`);
    if (!s.drop.boot) within(gone.short - (y0 - end.y), -0.3, 0.3, `${key} short`);
    else assert.ok(gone.short > 1, key);
    go(s, 1, 0, FREE.brief + 0.05, 1);
    const o = at(s);
    // Turned aside by a body on the way out, he brakes over a stride.
    const turned = bumped(s) || Object.keys((s.qbBody && s.qbBody.touch) || {}).length > 0;
    stop(s, 0.6);
    const rested = s.qb.y;
    stop(s, 0.9);
    assert.deepEqual(s.free.abandoned, gone, key);
    assert.ok(!s.free.ride, key);
    within(Math.abs(s.qb.y - o.y), 0, turned ? 0.75 : 0.1, `${key} stays`);
    within(Math.abs(s.qb.y - rested), 0, 0.1, `${key} stays put once stopped`);
  }
  // Several brief ones add up.
  const s = opened({ formation: "ucDoubles" });
  for (let i = 0; i < 4; i++) stop(go(s, i % 2 ? -1 : 1, 0, 0.15, 1), 0.05);
  assert.ok(s.free.abandoned && !s.free.ride);
  // A held key, and a throw on the way out.
  const k = stop(go(opened({ formation: "ucDoubles" }), 1, 0, 0.55), 0.5);
  assert.ok(k.free.abandoned && !k.free.ride);
  const q = go(opened({ formation: "ucDoubles", playerEyes: true }), 1, 0, 0.1, 1);
  queue(q);
  stop(q, 1);
  assert.ok(q.throwInfo && q.free.abandoned);
  // Pressed on up into the line, he has committed.
  const up = stop(go(opened({ formation: "ucDoubles" }), 0, 1, 0.28, 1), 0.5);
  assert.ok(up.free.abandoned && !up.free.ride);
  // Out of the pocket there is no going back.
  const o = go(opened({ formation: "ucDoubles" }), 1, 0, 0.1, 1);
  o.qb.x = o.ballX + FREE.box + 0.1;
  step(o);
  assert.ok(o.scramble);
  stop(o, 0.5);
  assert.ok(o.free.abandoned && !o.free.ride);
});

test("an assisted step up out of the drop goes as it does unsteered", () => {
  const climb = (s, share) => {
    until(s, s.drop.setTime * share);
    assert.ok(command(s, { type: "climb" }));
    return wait(s, 1.5);
  };
  for (const key of ["uc5", "uc7", "paShot", "screenDrift"]) {
    const call = under(key);
    for (const share of [0.65, 0.8, 0.95]) {
      const what = `${key} ${share}`;
      const plain = climb(snap(call), share);
      for (const pre of [(s) => stop(go(s, 1, 0, 0.1), 0), (s) => stop(go(s, 1, 0, 0.1, 1), 0.05), (s) => go(until(s, s.drop.setTime * share - 0.1), 1, 0, 0.1, 1)]) {
        const s = opened(call);
        pre(s);
        climb(s, share);
        assert.equal(s.free.abandoned, null, what);
        // Shifted aside, he may meet or miss a lineman the other didn't.
        within(Math.abs(s.qb.y - plain.qb.y), 0, bumped(s) || bumped(plain) ? 0.5 : 0.25, `${what} depth`);
        assert.ok(s.qbSet && !s.scramble && s.platform === "set", what);
      }
    }
  }
  // His own steering takes over from it.
  const s = stop(go(opened(under("uc7")), 1, 0, 0.1), 0);
  until(s, s.drop.setTime * 0.7);
  command(s, { type: "climb" });
  go(wait(s, 0.2), -1, 0, 0.6, 1);
  assert.ok(s.qb.vx < -5);
});

test("a drop he finished was never abandoned", () => {
  for (const [key, call] of passDrops) {
    const s = stop(go(opened(call), 1, 0, 0.12), 3);
    go(s, -1, 0, 0.6, 1);
    assert.equal(s.free.abandoned, null, key);
  }
  const s = go(set(), 1, 0, 0.6, 1);
  assert.equal(s.free.abandoned, null);
  // An assisted escape out of the drop gives it up for good.
  const a = stop(go(opened({ formation: "ucDoubles" }), 1, 0, 0.12), 1.2);
  assert.ok(command(a, { type: "escape", dir: 1 }));
  wait(a, 0.5);
  assert.ok(a.free.abandoned.short > 0);
});

test("short early moves don't get him sacked before the read", () => {
  const calls = ["uc7", "paShot", "paBoot", "screenDrift"].map(under);
  const alive = (call, move) => {
    let n = 0;
    for (let seed = 1; seed <= 6; seed++) {
      const s = wait(snap({ ...call, seed }, { rush: true }), 3, freeReady);
      move(s);
      until(s, s.drop.setTime + 0.2);
      if (s.phase === "live") n++;
    }
    return n;
  };
  for (const call of calls) {
    const plain = alive(call, () => {});
    for (const move of [(s) => stop(go(s, 1, 0, 0.6, 0), 0), (s) => stop(go(s, 0, 1, 0.6, 0), 0), (s) => stop(go(s, -1, 0, 0.05, 1), 0), (s) => stop(go(s, 0, 1, 0.15, 1), 0), (s) => stop(go(s, 0, 1, 0.35), 0), (s) => stop(go(s, 1, 0, 0.28), 0)]) {
      const n = alive(call, move);
      assert.ok(n >= plain - 1, `${call.concept}: ${n} of 6 alive, ${plain} unmoved`);
    }
  }
});

test("breaking out of any drop early leaves sound state", () => {
  for (const [key, call] of passDrops) {
    const s = snap(call);
    const beats = s.beats.slice();
    wait(s, 3, freeReady);
    const x = s.drop.boot ? s.bootSide : -1;
    go(s, x, -0.2, 0.6);
    assert.ok(s.qbSet && !s.blind && !s.free.ride, key);
    assert.ok(Number.isFinite(s.free.broke), key);
    assert.equal(s.platform, "moving", key);
    assert.ok(speed(s) > 4.8, `${key} at ${speed(s)}`);
    assert.ok(Number.isFinite(s.setPoint.x) && s.setPoint.y <= s.los - 3, `${key} setPoint`);
    assert.ok(s.setPoint.y > s.dropTarget.y - 1.5, key);
    assert.deepEqual(s.beats, beats);
    assert.ok(s.qbDrift >= 0 && s.qbDrift <= 1);
    stop(s, 0.8);
    assert.equal(s.platform, "set", key);
    assert.ok(freeReady(s));
  }
});

test("called runs and option keeps move as before", () => {
  for (const [key, call] of CALLS) {
    if (!DROPS[key].run && !DROPS[key].option) continue;
    const trace = (free) => {
      const s = snap({ ...call, freeScramble: free });
      wait(s, 0.3);
      command(s, { type: "keep" });
      go(s, 1, 0.5, 1.5);
      assert.equal(s.free, undefined, key);
      return [s.qb.x, s.qb.y, s.phase];
    };
    assert.deepEqual(trace(true), trace(false), key);
  }
});

test("a hitch never swallows steering", () => {
  const s = set();
  assert.ok(command(s, { type: "hitch" }));
  go(s, 1, 0, 0.15);
  assert.ok(s.qb.vx > 2);
  stop(s, 0.5);
  assert.ok(command(s, { type: "hitch" }));
  const y = s.qb.y;
  wait(s, 0.2);
  assert.ok(s.qb.y > y + 0.2, "a hitch after steering still steps up");
  go(s, -1, 0, 0.2);
  assert.ok(s.qb.vx < -2);
});

test("his body turns into a run and stays open to his eyes", () => {
  const s = set({ playerEyes: true }, true);
  const look = (sec, x, y) => {
    steer(s, x, y);
    for (let i = 0; i < Math.round(sec / DT); i++) {
      command(s, { type: "look", x: s.qb.x, y: s.qb.y + 12 });
      step(s);
    }
    return angleDiff(UP, s.qb.facing);
  };
  look(0.5, 0, 0);
  within(Math.abs(look(0.12, 1, 0)), 0, 0.1, "square in a step");
  within(look(1, 1, 0), -1.1, -0.6, "turned right");
  within(look(1, -1, 0), 0.6, 1.1, "turned left");
  within(Math.abs(look(1, 0, -1)), 0, 0.1, "square going back");
  within(Math.abs(look(0.8, 0, 0)), 0, 0.05, "square at rest");
  look(0.8, 1, 0);
  // Eyes on the far side: the body never turns its back on them.
  for (let i = 0; i < 40; i++) {
    command(s, { type: "look", x: s.qb.x - 10, y: s.qb.y + 8 });
    step(s);
  }
  assert.ok(Math.abs(angleDiff(Math.atan2(8, -10), s.qb.facing)) < 1.05);
});

test("off schedule only out of the pocket", () => {
  const s = set();
  go(s, 1, 0, 0.5);
  stop(s, 0.5);
  go(s, -1, 0, 0.8);
  stop(s, 0.5);
  go(s, 0, -1, 0.5);
  stop(s, 0.5);
  assert.ok(!s.scramble, "bursts inside the pocket");
  assert.equal(s.free.left, null);
  go(s, 1, 0, 3, undefined, (q) => !!q.scramble);
  within(s.qb.x - s.ballX, FREE.box, FREE.box + 0.4, "box edge");
  assert.equal(s.scramble.dir, 1);
  const b = go(set(), 0, -1, 3, undefined, (q) => !!q.scramble);
  within(b.setPoint.y - b.qb.y, FREE.deep, FREE.deep + 0.3, "behind the drop");
  assert.ok(b.steered.retreated > 3.5);
  assert.equal(b.qbDrift, 1);
});

const out = (q) => !!q.scramble;
function committed(s, t0, slack = 0.1) {
  assert.ok(s.scramble, "left the pocket");
  assert.equal(s.decidedAt, s.free.left.t);
  assert.equal(s.scramble.ttc, s.free.left.ttc);
  within(s.decidedAt - t0, -slack, slack, "commitment");
}

test("commitment is when the move out began", () => {
  let s = set();
  let t0 = s.t;
  committed(go(s, 1, 0, 3, undefined, out), t0);

  s = set();
  t0 = s.t;
  committed(go(s, 0, 1, 3, undefined, out), t0);

  // Walking out, and tapping out.
  s = set();
  t0 = s.t;
  committed(go(s, 1, 0, 3, 0, out), t0);
  s = set();
  s.qb.x += 2;
  t0 = s.t;
  while (!s.scramble && s.t < t0 + 3) {
    go(s, 1, 0, 0.13, undefined, out);
    if (!s.scramble) go(s, 0, 0, 0.2, undefined, out);
  }
  committed(s, t0);

  // Wiggling on the way.
  s = set();
  t0 = s.t;
  for (let i = 0; i < 20 && !s.scramble; i++) go(s, 1, i % 2 ? 0.7 : -0.7, 0.15, undefined, out);
  committed(s, t0);
});

test("moving about in the pocket earlier doesn't date the commitment", () => {
  let s = set();
  for (let i = 0; i < 6; i++) go(s, 0, i % 2 ? 1 : -1, 0.3);
  let t0 = s.t;
  committed(go(s, 1, 0, 3, undefined, out), t0, 0.15);

  s = set();
  for (let i = 0; i < 100; i++) go(s, Math.cos(i / 8), Math.sin(i / 8), DT);
  assert.ok(!s.scramble);
  go(s, 1, 0, 3, undefined, out);
  assert.ok(s.decidedAt > s.free.since + 1.2, `${s.decidedAt - s.free.since}`);

  // Up to the edge, a wait, then out.
  s = set();
  go(s, 1, 0, 0.45);
  stop(s, 0.8);
  t0 = s.t;
  committed(go(s, 1, 0, 3, undefined, out), t0);

  // A slide the same way, a short pause, then the escape.
  for (const pause of [0.3, 0.45]) {
    s = stop(go(set(), 1, 0, 0.6, 0), pause);
    t0 = s.t;
    committed(go(s, 1, 0, 3, undefined, out), t0);
    s = stop(go(set(), 1, 0, 0.6, 0), pause);
    t0 = s.t;
    committed(go(s, 1, 0, 3, 1, out), t0);
  }
  // A long light slide that turns into a run.
  s = go(set(), 1, 0, 0.8, 0);
  t0 = s.t;
  go(s, 1, 0, 3, 1, out);
  within(s.decidedAt - t0, -FREE.commitLead - 0.06, 0.05, "slide into a run");
  within(s.free.go.t - t0, -FREE.commitLead - 0.06, 0.05, "go");
  // A hesitation in the run itself doesn't break it.
  s = set();
  s.qb.x -= 2;
  t0 = s.t;
  go(s, 1, 0, 0.5);
  stop(s, 0.25);
  committed(go(s, 1, 0, 3, undefined, out), t0);
  // Nor does one after a first step taken under pressure.
  s = set();
  t0 = s.t;
  go(s, 1, 0, 0.25);
  stop(s, 0.25);
  for (const m of s.free.trail) m.r = { ...m.r, pressure: "muddy", ttc: 0.9 };
  committed(go(s, 1, 0, 3, undefined, out), t0);

  // Toward the edge, back, and out again.
  s = set();
  go(s, 1, 0, 0.5);
  go(s, -1, 0, 0.5);
  t0 = s.t;
  go(s, 1, 0, 3, undefined, out);
  within(s.decidedAt - t0, -0.05, 0.35, "after turning back");
});

test("the rush at commitment is kept, and leaving once is for good", () => {
  const s = snap({}, { rush: true });
  for (const d of s.defense) d.down = 99;
  wait(s, 1.7);
  const r = s.rushers[0];
  s.rushers = [r];
  r.rush.phase = "free";
  const pin = (sec, x, dist, until = () => false) => {
    steer(s, x, 0);
    for (let i = 0; i < Math.round(sec / DT) && !until(s); i++) {
      r.x = s.qb.x - dist;
      r.y = s.qb.y;
      step(s);
    }
  };
  pin(0.3, 0, 5);
  const t0 = s.t;
  pin(0.3, 1, 5);
  pin(2, 1, 20, out);
  committed(s, t0);
  assert.equal(s.scramble.pressure, "muddy");
  assert.equal(s.scramble.rusherId, r.id);
  const left = { ...s.free.left };
  const sc = { ...s.scramble };
  go(s, -1, 0, 0.8);
  stop(s, 0.5);
  go(s, -1, 0, 1.5);
  assert.deepEqual(s.free.left, left);
  assert.deepEqual(s.scramble, sc);
  assert.equal(s.decidedAt, left.t);
});

test("a boot steered along its path stays on schedule", () => {
  const call = { ...CALLS.get("paBoot"), formation: "ucDoubles" };
  for (const dy of [0, -0.3, 0.2]) {
    const s = snap(call);
    wait(s, 3, freeReady);
    const side = s.bootSide;
    go(s, side, dy, 3, undefined, (q) => (q.qb.x - q.ballX) * side > 10);
    assert.ok((s.qb.x - s.ballX) * side > 10);
    assert.ok(!s.scramble, `boot ${dy}`);
    go(s, side, 0, 2, undefined, out);
    assert.equal(s.scramble.dir, side);
  }
  // A light step with the roll, or forward, keeps it; one against it ends it.
  const rolling = () => {
    const q = snap(call);
    return wait(q, 4, (w) => w.t > w.drop.setTime + 0.2);
  };
  const plain = wait(rolling(), 1.12);
  for (const [dx, dy] of [[1, 0], [0, 1]]) {
    const q = rolling();
    stop(go(q, dx * q.bootSide, dy, 0.12));
    assert.ok(q.free.ride && !q.bootPlanted);
    assert.equal(q.platform, "moving");
    within((q.qb.x - plain.qb.x) * q.bootSide * dx + (q.qb.y - plain.qb.y) * dy, 0.55, 0.8, "over the roll");
    assert.equal(q.free.gait, "set");
  }
  // A step with the boot never takes him past his top speed.
  for (const [when, pace] of [[0, undefined], [0.6, undefined], [0.9, 0.25], [1.1, undefined], [1.4, 0.4]]) {
    const q = wait(snap(call), 3, freeReady);
    wait(q, when);
    steer(q, q.bootSide, 0, pace);
    let top = 0;
    wait(q, 1.2, (w) => ((top = Math.max(top, speed(w))), false));
    assert.ok(top <= q.qb.attrs.speed + 1e-6, `boot at ${top}`);
  }
  const back = stop(go(rolling(), 0, -1, 0.12));
  assert.ok(back.bootPlanted && speed(back) === 0);
  // Against the boot, the pocket ends where it always does.
  const s = snap(call);
  wait(s, 3, freeReady);
  go(s, -s.bootSide, 0, 3, undefined, out);
  within((s.ballX - s.qb.x) * s.bootSide, FREE.box, FREE.box + 0.4, "against the boot");
});

test("his own blockers slow him a little and never hold him", () => {
  // Without solid bodies he brushes through one.
  const through = (block) => {
    const s = set({}, true);
    go(s, 0, 1, 1);
    const b = s.blockers[0];
    let low = speed(s);
    const x = s.qb.x;
    for (let i = 0; i < 120; i++) {
      if (block) {
        b.x = s.qb.x;
        b.y = s.qb.y + 0.1;
      }
      step(s);
      low = Math.min(low, speed(s));
    }
    assert.ok(Math.abs(s.qb.x - x) < 1e-6);
    return { low, end: speed(s) };
  };
  unsolid(() => {
    const free = through(false);
    const held = through(true);
    within(held.low / free.end, 0.8, 0.95, "slowed");
    within(held.end / free.end, 0.99, 1.01, "slips free");
  });

  // With them he glances off a blocker standing his ground and runs on.
  const round = (off) => {
    const s = set({}, true);
    go(s, 0, 1, 1.2);
    const b = s.blockers[0];
    const o = at(s);
    const v = speed(s);
    const spot = { x: o.x + (off ?? 0), y: o.y + 2.5 };
    let low = v;
    let near = 9;
    let bend = 0;
    let i = 0;
    for (; i < 150 && s.qb.y < o.y + 10; i++) {
      if (off !== null) Object.assign(b, spot, { vx: 0, vy: 0 });
      step(s);
      low = Math.min(low, speed(s));
      bend = Math.max(bend, Math.abs(s.qb.x - o.x));
      if (off !== null) {
        near = Math.min(near, far(s, b));
        if (s.qbBody.touch[b.id]) Object.assign(spot, { x: b.x, y: b.y });
      }
    }
    return { low: low / v, end: speed(s) / v, near, bend, t: i * DT };
  };
  const clear = round(null);
  const square = round(0);
  const glance = round(0.4);
  for (const r of [square, glance]) {
    assert.ok(r.near > 0.6, `came within ${r.near}`);
    within(r.bend, 0.2, 1.3, "goes round him");
    within(r.end, 0.97, 1.01, "runs on at full speed");
  }
  within(square.low, 0.45, 0.85, "slowed by a square hit");
  within(square.t - clear.t, 0.05, 0.45, "seconds lost");
  within(glance.low, 0.75, 0.98, "slowed a little by a glance");
  assert.ok(glance.low > square.low && glance.t < square.t, "a glance costs less");
});

test("end line and sideline", () => {
  const s = set({ los: 3 });
  go(s, 0, -1, 4);
  assert.equal(s.phase, "live");
  within(s.qb.y, END_LINE_OWN + 0.49, END_LINE_OWN + 0.7, "end line");
  const o = go(set(), 1, 0, 6);
  assert.equal(o.phase, "dead");
  assert.ok(o.result.oob);
  assert.equal(o.result.kind, "sack");
  const r = go(set(), 0, 1, 3, undefined, (q) => q.qbRunner);
  go(r, -1, 0, 6);
  assert.ok(r.result.oob);
  assert.equal(r.result.kind, "scramble");
});

test("carry lingers briefly after he lets go", () => {
  const s = go(set({}, true), 1, 0, 1.5);
  const v = speed(s);
  within(s.free.carry.speed, v - 0.01, v + 0.01, "carry at speed");
  stop(s, 0.15);
  assert.ok(speed(s) < v - 1.5);
  within(s.free.carry.speed, v - 0.01, v + 0.01, "carry just after");
  assert.ok(s.free.carry.vx > 7);
  // Then it fades 9 yd/s a second, from 0.2 s on.
  stop(s, 0.35);
  within(s.free.carry.speed, v - 3.1, v - 2.3, "fading");
  stop(s, 0.5);
  assert.equal(s.free.carry.speed, 0);
  assert.equal(s.free.effort, 0);
  assert.equal(s.free.held, 0);
  // A cut just before letting go doesn't spend the hold.
  const c = go(set({}, true), 1, 0, 1.5);
  go(c, 0, 1, 0.08);
  assert.ok(speed(c) < v - 0.5);
  stop(c, 0.15);
  within(c.free.carry.speed, v - 0.01, v + 0.01, "carry after a cut");
  // The drop's own pace is not carried.
  const d = snap({ formation: "ucDoubles" });
  wait(d, 3, freeReady);
  go(d, 1, 0, 0.1);
  stop(d, 0.8);
  assert.ok(speed(d) > 3);
  assert.equal(d.free.carry.speed, 0);
  assert.equal(d.free.gait, "set");
});

test("assisted moves work after he has steered", () => {
  const tapped = () => stop(go(set(), 1, 0, 0.12), 0.5);
  let s = tapped();
  let o = at(s);
  assert.ok(command(s, { type: "climb" }));
  wait(s, 1);
  within(s.qb.y - o.y, 1, 2.6, "climb");
  assert.ok(!s.scramble);
  assert.equal(s.platform, "set");

  s = tapped();
  const t0 = s.t;
  assert.ok(command(s, { type: "escape", dir: -1, decidedAt: t0 - 0.2 }));
  wait(s, 0.8);
  assert.equal(s.scramble.dir, -1);
  within(s.decidedAt, t0 - 0.21, t0 - 0.19, "decided at the press");
  assert.ok(s.qb.vx < -6.5);
  assert.ok(command(s, { type: "plant" }));
  wait(s, 0.6);
  assert.equal(speed(s), 0);

  s = tapped();
  command(s, { type: "escape", dir: 1 });
  wait(s, 0.6);
  // Up to the back of his own tackle.
  go(s, 0, 1, 0.9, undefined, (q) => q.qb.vy > 6.5);
  assert.equal(s.escapeDir, 0);
  assert.ok(s.qb.vy > 6.5, "steering takes over at pace");

  s = tapped();
  assert.ok(command(s, { type: "run" }));
  wait(s, 3, (q) => q.qbRunner);
  assert.ok(s.qbRunner && s.scramble);

  // During the drop too.
  s = snap({ formation: "ucDoubles" });
  wait(s, 3, freeReady);
  go(s, 1, 0, 0.12);
  stop(s, 1.2);
  assert.ok(s.free.ride);
  assert.ok(command(s, { type: "escape", dir: 1 }));
  wait(s, 1);
  assert.ok(s.qbSet && s.scramble && s.qb.vx > 6);

  // An escape under way before he first steers.
  s = set();
  command(s, { type: "escape", dir: 1 });
  wait(s, 0.6);
  const sc = s.scramble;
  go(s, 1, 0, 0.1);
  assert.equal(s.scramble, sc);
  assert.equal(s.free.left.t, sc.t0);
  assert.ok(s.qb.vx > 5);
});

test("the movement steps can be driven on their own", () => {
  const s = snap();
  wait(s, 0.8);
  const f = startFree(s);
  const mv = { x: 1, y: 0, manual: true };
  for (let i = 0; i < 90; i++) {
    freeMove(s, mv, DT);
    freeTrack(s, mv, DT);
  }
  assert.ok(s.qb.vx > 7 && f.gait === "run");
  freeBrake(s, DT);
  step(s);
  assert.ok(s.qbSet && s.setPoint && s.steered);
});
