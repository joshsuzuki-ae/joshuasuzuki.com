// Backs keep further off the lens while the quarterback turns his head
// through a play-action fake (qb/gfx/camera/turn-room.js).
import test from "node:test";
import assert from "node:assert/strict";
import { loadTree, run, reachSide, swing } from "./qb-head-turn-hands.js";
import { TURN_ROOM, roomAt } from "../qb/gfx/camera/turn-room.js";

const CURVE = swing({ far: 150 });
let M;
test.before(async () => { M = await loadTree(); });

function pass(r) {
  let near = 9, joint = 9, jump = 0, prev = null;
  for (const q of r.frames) {
    if (!q.back) continue;
    near = Math.min(near, q.back.far); joint = Math.min(joint, q.back.near);
    if (prev !== null) jump = Math.max(jump, Math.abs(q.back.lane[0] - prev));
    prev = q.back.lane[0];
  }
  return { near, joint, jump, end: Math.abs(prev) };
}

test("room is given beside the camera and none far off", () => {
  assert.ok(roomAt(0.8, 0, TURN_ROOM.free) > 1);
  assert.equal(roomAt(0, 0, TURN_ROOM.free), TURN_ROOM.most);
  assert.equal(roomAt(2.5, 0, TURN_ROOM.free), 0);
  assert.equal(roomAt(0.5, -5, TURN_ROOM.free), 0);
  assert.equal(roomAt(0.5, 4, TURN_ROOM.free), 0);
});

test("under center the back passes clear of the lens and drifts home", () => {
  for (const name of ["2026-12-30:shanahan", "2027-01-11:johnson"]) {
    const off = pass(run(M, name, { until: 1.6 })), r = run(M, name, { curve: CURVE, until: 3 }), on = pass(r);
    assert.ok(on.near > 1.4 && on.near > off.near + 0.5, `${name}: ${off.near} -> ${on.near}`);
    assert.ok(on.joint > 1, `${name}: ${on.joint}`);
    assert.ok(on.jump < 0.2, `${name}: jumps ${on.jump}`);
    assert.ok(on.end < 0.05, `${name}: ends ${on.end} off`);
    const side = reachSide(r);
    assert.equal(Math.sign(side.back), side.told);
  }
});

test("in the gun the back is moved a little at most", () => {
  const r = run(M, "gunTrey/paShot", { curve: CURVE, until: 1.5 }), on = pass(r);
  assert.ok(on.near > 1.25 && on.jump < 0.1);
  assert.ok(Math.max(...r.frames.map((q) => Math.abs(q.back.lane[0]))) <= TURN_ROOM.gunMost + 0.01);
});

test("a back thrown to is back on his line for the catch", () => {
  let left = null, most = 0;
  run(M, "2027-01-11:johnson", { curve: CURVE, act: { kind: "throw", at: 1.0, to: "rb" }, until: 4, each(q, { s }) {
    if (q.back) most = Math.max(most, Math.abs(q.back.lane[0]));
    if (s.phase === "air" && s.throwInfo.targetId === s.byRole.rb.id && q.back) left = Math.abs(q.back.lane[0]);
  } });
  assert.ok(most > 1, `moved ${most}`);
  assert.ok(left !== null && left < 0.15, `left ${left}`);
});

test("a back drawn clear stays in the picture after an early throw", () => {
  const act = { kind: "throw", at: 0.8 };
  const gone = (r) => r.frames.filter((q) => q.phase === "air" && !q.back).length;
  const off = run(M, "2026-12-30:shanahan", { act, until: 1.4, hides: true });
  const on = run(M, "2026-12-30:shanahan", { curve: CURVE, act, until: 1.4, hides: true });
  assert.ok(gone(off) > 3, "the game hides him here");
  assert.equal(gone(on), 0);
  assert.ok(pass(on).near > 1.3);
});
