// Reading the lane a throw travels on solid bodies (qb/js/sim/lane-read.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, leadPoint, routeLead, autoThrowType, catchContest, readSnapshot } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { solveArc } from "../qb/js/sim/ball.js";
import { inLane } from "../qb/js/sim/ball-read.js";
import { LANE_READ, throughLane, forgetLanes, steadyLanes, clearAnswer, laneScan } from "../qb/js/sim/lane-read.js";

const REAL = LANE_READ.risk;
const ID = "o_X";

function snap(until = 2, seed = 42) {
  const s = createSnap({ seed, knobs: KNOBS, los: 30, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "flood", kill: "flood", coverage: "cover3", auto: true });
  command(s, { type: "snap" });
  for (const d of s.defense) d.down = 99;
  s.rushers = [];
  for (let i = 0; i < 600 && s.phase === "live" && s.t < until; i++) step(s);
  assert.equal(s.solid, 1);
  return s;
}
// The same once ID is out of his break, which comes later on some snaps.
// Where a teammate knocked him off his line, the next snap is taken.
function broken() {
  for (let seed = 42; ; seed++) {
    const s = snap(2.7, seed);
    const r = s.byId[ID];
    for (let i = 0; i < 90 && !r.breaks[0].made; i++) step(s);
    if (!r.route.run.give || seed === 52) return s;
  }
}
// A made-up lane in front of ID: `risk(to, type)`.
function lane(risk) {
  LANE_READ.risk = (s, from, to, type) => {
    const k = to.id === ID ? risk(to, type, s) : 0;
    return { risk: k, pick: 0, by: k > 0 ? s.defense[0].id : null, t: 0.4, x: from.x, y: from.y, z: 2 };
  };
  forgetLanes();
}
function release(s, throwType) {
  assert.ok(command(s, { type: "throw", id: ID, throwType }));
  for (let i = 0; i < 120 && s.phase === "live"; i++) step(s);
  assert.equal(s.phase, "air");
  return s.throwInfo;
}
const openOf = (s) => readSnapshot(s).find((x) => x.id === ID);
test.afterEach(() => {
  LANE_READ.risk = REAL;
  LANE_READ.on = true;
  forgetLanes();
});

test("a body in the lane costs the picture what it costs in catches", () => {
  assert.equal(throughLane(1, 0), 1);
  assert.equal(throughLane(3, 0), 1.4);
  for (const open of [0.3, 0.7, 1.2]) {
    assert.ok(throughLane(open, 0.2) < open);
    assert.ok(throughLane(open, 0.5) < throughLane(open, 0.2));
    assert.ok(throughLane(open, 0.3, 0.2) < throughLane(open, 0.3));
  }
  const s = snap();
  const r = s.byId[ID];
  lane(() => 0);
  const clear = openOf(s);
  assert.equal(catchContest(s, r).lane, null);
  lane(() => 0.8);
  const shut = openOf(s);
  const c = catchContest(s, r);
  assert.equal(c.risk, 0.8);
  assert.equal(c.lane, s.defense[0].id);
  assert.equal(inLane(s, solveArc(s.qb, c.C, "bullet"), c.C, "bullet", ID), s.defense[0].id);
  assert.ok(shut.open < clear.open - 0.3, `${shut.open} ${clear.open}`);
  assert.equal(shut.look, clear.open);
  assert.ok(readSnapshot(s, (p) => p === r, { glance: true })[0].open < clear.open - 0.3);
});

test("he takes the ball that clears a body, and a forced bullet stays a bullet", () => {
  lane((to, type) => (type === "bullet" ? 0.4 : 0));
  const s = snap();
  const type = autoThrowType(s, s.byId[ID]);
  assert.notEqual(type, "bullet");
  assert.equal(catchContest(s, s.byId[ID]).type, type);
  const ti = release(s, type);
  assert.equal(ti.type, type);
  assert.deepEqual([ti.lane.by, ti.lane.over, ti.lane.from, ti.lane.was, ti.lane.risk], [s.defense[0].id, true, "bullet", 0.4, 0]);
  const forced = release(snap(), "bullet");
  assert.equal(forced.type, "bullet");
  assert.equal(forced.lane.over, false);
  assert.equal(forced.lane.risk, 0.4);
});

test("he moves the aim a little round a body, never toward the sideline's edge", () => {
  const s = broken();
  const r = s.byId[ID];
  lane(() => 0);
  const P = leadPoint(s, r, "bullet");
  // Clearer the further the aim is from the plain spot.
  lane((to) => Math.max(0, 0.4 - 0.6 * Math.hypot(to.x - P.x, to.y - P.y)));
  const Q = leadPoint(s, r, "bullet");
  const moved = Math.hypot(Q.x - P.x, Q.y - P.y);
  assert.ok(moved > 0.2 && moved <= 0.61, `${moved}`);
  assert.ok(catchContest(s, r, "bullet").risk < 0.4);
  const edge = LANE_READ.edge;
  try {
    LANE_READ.edge = P.x + 1;
    lane((to) => (to.x < P.x ? 0 : 0.4));
    assert.deepEqual(leadPoint(s, r, "bullet"), P);
  } finally {
    LANE_READ.edge = edge;
  }
  // The same at the release, round the spot it would have gone to.
  lane(() => 0);
  const plain = broken();
  const A = release(plain, "bullet").aim;
  lane((to) => Math.max(0, 0.4 - 0.6 * Math.hypot(to.x - A.x, to.y - A.y)));
  const ti = release(s, "bullet");
  assert.ok(ti.lane && ti.lane.shift && ti.lane.risk < ti.lane.was);
  // The flight is timed so he meets it in stride.
  assert.ok(ti.lane.pace > 0.85 && ti.lane.pace < 1.15, `${ti.lane.pace}`);
  const on = ((ti.lane.shift.x * r.vx + ti.lane.shift.y * r.vy) / Math.hypot(r.vx, r.vy));
  assert.ok((s.ball.T - plain.ball.T) * on > 0, `${s.ball.T} ${plain.ball.T} ${on}`);
  for (const q of [plain, s]) for (let i = 0; i < 200 && q.phase === "air"; i++) step(q);
  assert.ok(s.catchInfo.dr < plain.catchInfo.dr + 0.2, `${s.catchInfo.dr} ${plain.catchInfo.dr}`);
});

test("the aim stays put for a throw made before his break", () => {
  const s = snap();
  const r = s.byId[ID];
  lane(() => 0);
  const P = leadPoint(s, r, "bullet");
  lane((to) => Math.max(0, 0.4 - 0.6 * Math.hypot(to.x - P.x, to.y - P.y)));
  assert.deepEqual(leadPoint(s, r, "bullet"), P);
});

test("a throw into a plainly covered window goes in as it is", () => {
  const s = broken();
  const r = s.byId[ID];
  lane(() => 0);
  const kind = autoThrowType(s, r);
  const P = leadPoint(s, r, kind);
  const A = release(broken(), kind).aim;
  const at = s.t;
  // Shut as he presses, half open by the time it leaves.
  lane((to, type, q) => (type !== kind ? 0 : q.t === at ? 0.8 : Math.max(0.1, 0.4 - 0.6 * Math.hypot(to.x - A.x, to.y - A.y))));
  assert.equal(autoThrowType(s, r), kind);
  assert.deepEqual(leadPoint(s, r, kind), P);
  const ti = release(s, kind);
  assert.equal(ti.lane.shift, null);
  assert.equal(s.laneShut, undefined);
});

test("reading lanes ahead changes nothing about the throw", () => {
  const play = (look) => {
    const s = createSnap({ seed: 7, knobs: KNOBS, los: 30, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "drive", kill: "drive", coverage: "cover3", auto: true });
    command(s, { type: "snap" });
    for (let i = 0; i < 600 && s.phase === "live" && s.t < 2.2; i++) {
      step(s);
      if (look && i % 10 === 0) readSnapshot(s);
    }
    const r = s.byId[s.reads[1].id];
    if (look) readSnapshot(s);
    command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) });
    for (let i = 0; i < 400 && (s.phase === "live" || s.phase === "air"); i++) step(s);
    return JSON.stringify([s.throwInfo.aim, s.throwInfo.type, s.throwInfo.lane, s.ball.target, s.result || s.catchKind]);
  };
  lane(() => 0);
  LANE_READ.risk = (s, from, to, type) => ({ risk: type === "lob" ? 0.05 : 0.3 + 0.1 * Math.sin(to.x * 3 + to.y), pick: 0, by: s.defense[0].id, t: 0.4, x: 0, y: 0, z: 2 });
  forgetLanes();
  assert.equal(play(true), play(false));
  // A lead kept for one moment follows a change of arm within it.
  const s = snap();
  const r = s.byId[ID];
  lane(() => 0);
  const was = leadPoint(s, r, "bullet");
  s.knobs = { ...s.knobs, arm: s.knobs.arm * 0.8 };
  assert.deepEqual(leadPoint(s, r, "bullet"), routeLead(s, r, "bullet"));
  assert.notDeepEqual(was, routeLead(s, r, "bullet"));
});

test("switched off, the old reading comes back", () => {
  const s = snap();
  lane(() => 0.8);
  LANE_READ.on = false;
  assert.equal(catchContest(s, s.byId[ID]).risk, undefined);
  assert.equal(openOf(s).risk, undefined);
});

test("keys pass over a gap open for an instant and a beat that gets tipped", () => {
  const curve = steadyLanes([{ open: 0.6, look: 1 }, { open: 1, look: 1 }, { open: 0.6, look: 1 }]);
  assert.ok(curve[1].open < 1 && curve[1].open > 0.6);
  assert.equal(curve[0].open, 0.6);
  const a = { touched: 0.5, out: 1, int: 0, comp: 0.5, value: 1 };
  const b = { out: 1, int: 0, comp: 0.75, value: 0.95 };
  assert.equal(clearAnswer(a, [b]), b);
  assert.equal(clearAnswer(a, [{ ...b, value: 0.5 }]), a);
  assert.equal(clearAnswer(a, [{ ...b, int: 0.125 }]), a);
  const c = { ...a, touched: 0.125 };
  assert.equal(clearAnswer(c, [b]), c);
});

test("the key's scan glances less often down a clear lane", () => {
  const s = snap();
  const r = s.byId[ID];
  let looks = 0;
  let risk = 0;
  lane(() => (looks++, risk));
  const scan = laneScan(s.t + 1);
  const glance = () => {
    for (let i = 0; i < 3; i++) step(s);
    return readSnapshot(s, (p) => p === r, scan)[0];
  };
  const seen = Array.from({ length: 9 }, glance);
  assert.equal(looks, 3);
  assert.deepEqual(seen.slice(0, 4).map((x) => !!x.held), [false, true, true, false]);
  risk = 0.8;
  while (glance().held);
  looks = 0;
  const shut = [glance(), glance()];
  assert.equal(looks, 2);
  assert.ok(shut.every((x) => !x.held && x.open < x.look));
  scan.until = s.t;
  assert.ok(glance().held);
  assert.equal(looks, 2);
  // Looks the key drops don't start the count.
  let keeps = false;
  const some = laneScan(Infinity, () => keeps);
  const next = () => (step(s), !!readSnapshot(s, (p) => p === r, some)[0].held);
  risk = 0;
  assert.deepEqual([next(), next()], [true, true]);
  keeps = true;
  assert.deepEqual([next(), next(), next(), next()], [false, true, true, false]);
  const curve = steadyLanes([{ open: 1, look: 1 }, { open: 1, look: 1, held: true }, { open: 0.6, look: 1 }]);
  assert.ok(curve[1].open < 0.81 && curve[1].open > 0.6, `${curve[1].open}`);
});
