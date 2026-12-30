// The quarterback's own movement under setup.freeScramble
// (qb/js/sim/free-scramble.js and updateQb in qb/js/sim/engine.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, DT } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { CONCEPTS, DROPS, dropFor } from "../qb/js/sim/offense.js";
import { FIELD_WIDTH, END_LINE_OWN } from "../qb/js/sim/field.js";
import { angleDiff } from "../qb/js/sim/geom.js";
import { FREE, freeOn, freeFrom, freeReady, startFree, freeMove, freeBrake, freeTrack, onBootPath } from "../qb/js/sim/free-scramble.js";

const UP = Math.PI / 2;

function snap(more = {}, { rush = false } = {}) {
  const s = createSnap({ seed: 42, knobs: KNOBS, los: 50, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "verts", kill: "smash", coverage: "cover3", auto: true, scramble: true, freeScramble: true, ...more });
  command(s, { type: "snap" });
  if (!rush) {
    for (const d of s.defense) d.down = 99;
    s.rushers = [];
  }
  if (s.drop.rpo && !s.drop.run) command(s, { type: "pull" });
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
  for (let i = 0; i < 90; i++) {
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
  within(fwd.t90, 0.4, 0.7, "t90");
  const side = ramp(set({}, true), 1, 0);
  within(side.top, fwd.top * 0.93, fwd.top, "sideways");
  const back = ramp(set({}, true), 0, -1);
  within(back.top, 5.5, side.top - 0.5, "back");
});

test("a tap is a pocket step, and taps in a row stay steps", () => {
  for (const sec of [0.05, 0.1, 0.15]) {
    for (const [x, y] of [[1, 0], [0, 1], [0, -1]]) {
      const s = set();
      const o = at(s);
      go(s, x, y, sec);
      assert.equal(s.free.gait, "step");
      stop(s);
      within(far(s, o), 0.6, 1.2, `tap ${sec} s toward ${x},${y}`);
      assert.equal(s.free.gait, "set");
      assert.equal(s.free.runAt, null);
      assert.equal(s.platform, "set");
      assert.ok(!s.scramble);
    }
  }
  const s = set();
  for (let i = 0; i < 4; i++) {
    go(s, i % 2 ? -1 : 1, 0, 0.13);
    stop(s, 0.08);
  }
  assert.equal(s.free.runAt, null);
});

test("analog pace runs from a step to a full scramble", () => {
  const tops = [0, 0.5, 1].map((p) => ramp(set({}, true), 1, 0, p).top);
  within(tops[0], 3, 3.6, "light push");
  assert.ok(tops[1] > tops[0] + 1 && tops[2] > tops[1] + 1, tops.join());
  const s = go(set(), 1, 0, 0.7, 1);
  assert.equal(s.free.gait, "run");
  assert.ok(s.free.effort > 0.95 && s.free.runAt > s.free.since);
  within(s.free.held, 0.65, 0.75, "held");
  go(s, 1, 0, 0.6, 0);
  within(speed(s), 3, 3.6, "eased off");
  assert.equal(s.free.gait, "step");
});

test("braking is short and cuts cost a little", () => {
  let s = go(set({}, true), 1, 0, 1.2);
  let o = at(s);
  stop(s, 0.45);
  assert.equal(speed(s), 0);
  within(far(s, o), 0.6, 1.5, "stopping distance");

  s = go(set({}, true), 1, 0, 1.2);
  o = at(s);
  const v0 = speed(s);
  let low = v0;
  go(s, 0, 1, 0.6, undefined, (q) => ((low = Math.min(low, speed(q))), false));
  within(low / v0, 0.7, 0.92, "kept through a right angle");
  within(s.qb.x - o.x, 0, 1, "drift");
  assert.ok(s.qb.vy > 7);

  // A reversal, with the gap a keyboard leaves between keys.
  s = go(set({}, true), 1, 0, 1.2);
  o = at(s);
  stop(s, 0.08);
  go(s, -1, 0, 0.65);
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
  go(t, 0, 1, 1);
  assert.ok(t.scramble, "a tuck takes the play off schedule");
  within(speed(t), 7.95, 8.05, "tucked");
});

test("the line is crossed on purpose", () => {
  // Letting go just short of it.
  let s = go(set(), 0, 1, 3, undefined, (q) => q.qb.y > q.los - 0.6);
  stop(s);
  assert.ok(!s.qbRunner && s.qb.y <= s.los + 0.3);
  // A shallow angle slides along behind it.
  s = set();
  s.qb.x -= 4;
  go(s, 1, 0, 0.1, 1);
  s.qb.y = s.los - 2;
  go(s, 0.96, 0.28, 1.2, 1);
  assert.ok(!s.qbRunner);
  assert.ok(s.qb.vx > 6);
  // A light push stops short; a firm one goes through.
  go(s, 0, 1, 1, 0);
  assert.ok(!s.qbRunner);
  go(s, 0, 1, 1, 1);
  assert.ok(s.qbRunner);
  // A throw waiting to come out is not lost to the line.
  s = go(set({ playerEyes: true }), 0, 1, 3, undefined, (q) => q.qb.y > q.los - 0.3);
  command(s, { type: "look", x: s.qb.x - 10, y: s.qb.y + 2 });
  wait(s, 0.05);
  const r = s.receivers.slice().sort((a, b) => b.x - a.x)[0];
  s.qbEyes.angle = Math.PI;
  assert.ok(command(s, { type: "throw", id: r.id, throwType: "bullet" }));
  wait(s, 1);
  assert.ok(s.throwInfo, "the ball came out");
  assert.ok(!s.qbRunner);
});

test("every drop is covered and control opens on time", () => {
  assert.deepEqual([...CALLS.keys()].sort(), Object.keys(DROPS).sort());
  for (const [key, call] of passDrops) {
    const s = snap(call);
    assert.equal(s.dropKey, key);
    const from = freeFrom(s);
    const d = s.drop;
    within(from, Math.max(0.25, d.fake || 0, d.mesh || 0), Math.max(0.4, d.fake || 0, d.mesh || 0) + 0.05, key);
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
    within(u.qb.y - plain.qb.y, -0.15, 0.15, `${key} depth`);
    within(u.qb.x - plain.qb.x, 0.55, 1.2, `${key} shift`);
    within(u.setPoint.y - plain.setPoint.y, -0.05, 0.05, `${key} setPoint`);
    assert.deepEqual(u.beats, plain.beats);
    assert.ok(!u.scramble && u.qbSet, key);
    assert.ok(u.qbDrift < 0.05, key);
    assert.equal(u.free.runAt, null, key);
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
    assert.ok(speed(s) > 5.5, `${key} at ${speed(s)}`);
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
  go(s, 1, 0, 0.1);
  assert.ok(s.qb.vx > 2);
  stop(s, 0.5);
  assert.ok(command(s, { type: "hitch" }));
  const y = s.qb.y;
  wait(s, 0.2);
  assert.ok(s.qb.y > y + 0.2, "a hitch after steering still steps up");
  go(s, -1, 0, 0.1);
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
    assert.ok(onBootPath(s));
    go(s, side, 0, 2, undefined, out);
    assert.equal(s.scramble.dir, side);
  }
  // Against the boot, the pocket ends where it always does.
  const s = snap(call);
  wait(s, 3, freeReady);
  go(s, -s.bootSide, 0, 3, undefined, out);
  within((s.ballX - s.qb.x) * s.bootSide, FREE.box, FREE.box + 0.4, "against the boot");
});

test("his own blockers slow him a little and never hold him", () => {
  const through = (block) => {
    const s = set({}, true);
    go(s, 0, 1, 1);
    const b = s.blockers[0];
    let low = speed(s);
    const x = s.qb.x;
    for (let i = 0; i < 90; i++) {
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
  const free = through(false);
  const held = through(true);
  within(held.low / free.end, 0.8, 0.95, "slowed");
  within(held.end / free.end, 0.99, 1.01, "slips free");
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
  const s = go(set({}, true), 1, 0, 1.2);
  const v = speed(s);
  within(s.free.carry.speed, v - 0.01, v + 0.01, "carry at speed");
  stop(s, 0.05);
  within(s.free.carry.speed, v - 0.01, v + 0.01, "carry just after");
  assert.ok(s.free.carry.vx > 7);
  stop(s, 0.25);
  within(s.free.carry.speed, 2, v - 1, "fading");
  stop(s, 0.6);
  assert.equal(s.free.carry.speed, 0);
  assert.equal(s.free.effort, 0);
  assert.equal(s.free.held, 0);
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
  go(s, 0, 1, 0.5);
  assert.equal(s.escapeDir, 0);
  assert.ok(s.qb.vy > 6.5, "steering takes over at pace");
  assert.ok(command(s, { type: "plant" }));
  wait(s, 0.6);
  assert.equal(speed(s), 0);

  s = tapped();
  assert.ok(command(s, { type: "run" }));
  wait(s, 3, (q) => q.qbRunner);
  assert.ok(s.qbRunner && s.scramble);

  // During the drop too.
  s = snap({ formation: "ucDoubles" });
  wait(s, 3, freeReady);
  go(s, 1, 0, 0.12);
  stop(s, 0.9);
  assert.ok(s.free.ride);
  assert.ok(command(s, { type: "escape", dir: 1 }));
  wait(s, 0.7);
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
  for (let i = 0; i < 60; i++) {
    freeMove(s, mv, DT);
    freeTrack(s, mv, DT);
  }
  assert.ok(s.qb.vx > 7 && f.gait === "run");
  freeBrake(s, DT);
  step(s);
  assert.ok(s.qbSet && s.setPoint && s.steered);
});
