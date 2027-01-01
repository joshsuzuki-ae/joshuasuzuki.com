// Backs keep a little further off the lens while the quarterback turns
// his head through a play-action fake (qb/gfx/camera/turn-room.js).
import test from "node:test";
import assert from "node:assert/strict";
import { DT, loadTree, makeSnap, run, reachSide, swing } from "./qb-head-turn-hands.js";
import { TURN_ROOM, roomAt, withTurnRoom } from "../qb/gfx/camera/turn-room.js";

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

// How much later a back who checks before he releases comes by, read off
// when he starts. Such backs stand in where no other comes close by.
function lateBy(name) {
  const s = makeSnap(M, name);
  for (let i = 0; i < 600 && s.phase === "presnap"; i++) { M.engine.command(s, { type: "snap" }); M.engine.step(s, DT); }
  M.engine.step(s, DT);
  const start = (s.byRole.rb && s.byRole.rb.startAt) || 0;
  return s.physics === 2 && !s.playAction && start > 0.6 ? start - 0.6 + 0.4 * Math.max(0, s.drop.fake - 0.8) : 0;
}

test("room is given beside the camera and none far off", () => {
  assert.ok(Math.abs(roomAt(0.5, 0, TURN_ROOM.free) - (TURN_ROOM.free - 0.5)) < 1e-9);
  assert.equal(roomAt(-0.5, 0, TURN_ROOM.free), TURN_ROOM.most);
  assert.equal(roomAt(2.5, 0, TURN_ROOM.free), 0);
  assert.equal(roomAt(0.5, -6, TURN_ROOM.free), 0);
  assert.equal(roomAt(0.5, 4, TURN_ROOM.free), 0);
});

test("under center the back passes at about handoff distance, no faster aside, and drifts home", () => {
  for (const name of ["2026-12-27:shanahan", "2026-12-28:shanahan"]) {
    const late = lateBy(name), r = run(M, name, { curve: CURVE, until: 3 + late }), on = pass(r);
    // A fake the simulation lays out itself brings the back by about a
    // yard off, so the plain lane may already give the whole room and
    // moves aside slowly. There he is asked to pass no nearer than that,
    // and to move no faster than the wide lane's own pace.
    const laid = !!r.s.playAction, off = pass(run(M, name, { until: laid ? Math.max(1.6, r.fake + 0.4) : 1.6 + late }));
    const wider = laid ? Math.max(off.near - 0.03, Math.min(off.near + 0.3, 1.2)) : off.near + 0.3;
    const widest = laid ? Math.max(1.55, off.near + 0.1) : 1.55;
    const pace = laid ? Math.max(off.jump, TURN_ROOM.out * DT) : off.jump, early = laid ? Math.max(1.4, r.fake + 0.2) : 1.4 + late;
    assert.ok(on.near > 1.15 && on.near < widest && on.near > wider, `${name}: ${off.near} -> ${on.near}`);
    assert.ok(on.joint > 0.85, `${name}: ${on.joint}`);
    assert.ok(pass({ frames: r.frames.filter((q) => q.t < early) }).jump <= pace + 1e-6, `${name}: drifts faster`);
    assert.ok(on.jump < 0.11, `${name}: jumps ${on.jump}`);
    assert.ok(on.end < 0.05, `${name}: ends ${on.end} off`);
    const side = reachSide(r);
    assert.equal(Math.sign(side.back), side.told);
  }
});

test("a blocker with a rusher to meet keeps his plain lane", () => {
  let room = null;
  const lanes = withTurnRoom({ reset() {}, get: () => null, update(list, s, o) { room = o.room; } }, () => true);
  const qb = { id: "q", x: 0, y: 0 }, rb = { id: "b", x: 0, y: -3, block: { rusherId: "d" } };
  const s = { qb, offense: [qb, rb], byRole: { rb }, phase: "live", t: 0.5, drop: { fake: 0.75 } };
  lanes.update([], s, { dt: 1 / 60, frame: { eyes: "q", headTurn: { on: 1, yaw: 1, side: 1 } } });
  const L = { nx: 1, off: 0.3 };
  assert.equal(room.lay(rb, L, 0, -1, 0, 6, 1, 0.7, 0.78, 1, 1 / 60), null);
  const spare = { id: "c", block: { rusherId: null } };
  assert.ok(room.lay(spare, L, 0, -1, 0, 6, 1, 0.7, 0.78, 1, 1 / 60).want > 1);
  // Given one on the way, he eases back.
  spare.block.rusherId = "d";
  let W = null;
  for (let i = 0; i < 30; i++) W = room.lay(spare, L, 0, -1, 0, 6, 1, 0.7, 0.78, 1, 1 / 60);
  assert.equal(W, null);
});

test("in the gun the back stays on his line", () => {
  const r = run(M, "gunTrey/paShot", { curve: CURVE, until: 1.5 });
  assert.ok(r.frames.every((q) => !q.back || q.back.lane[0] === 0));
});

test("a back thrown to is back on his line for the catch", () => {
  let left = null, most = 0;
  const name = "2026-12-28:mcvay", late = lateBy(name);
  const r = run(M, name, { curve: CURVE, act: { kind: "throw", at: 1.0 + late, to: "rb" }, until: 4, each(q, { s }) {
    if (q.back) most = Math.max(most, Math.abs(q.back.lane[0]));
    if (s.phase === "air" && s.throwInfo.targetId === s.byRole.rb.id && q.back) left = Math.abs(q.back.lane[0]);
  } });
  // A laid fake already carries him about half a yard aside.
  if (r.s.playAction) most += 0.5;
  assert.ok(most > 1, `moved ${most}`);
  assert.ok(left !== null && left < 0.15, `left ${left}`);
});

test("a back drawn clear stays in the picture after an early throw", () => {
  const name = "2026-12-29:mcvay", late = lateBy(name), act = { kind: "throw", at: 0.8 + late };
  const gone = (r) => r.frames.filter((q) => q.phase === "air" && !q.back).length;
  const off = run(M, name, { act, until: 1.4 + late, hides: true });
  const on = run(M, name, { curve: CURVE, act, until: 1.4 + late, hides: true });
  assert.ok(gone(off) > 3, "the game hides him here");
  assert.equal(gone(on), 0);
  assert.ok(pass(on).near > 1.1);
});
