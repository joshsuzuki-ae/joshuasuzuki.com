// After a catch on solid snaps: idle linemen stop, receivers keep apart and
// distant chasers ease off whatever their rank (qb/js/sim/after-catch.js).
import test from "node:test";
import assert from "node:assert/strict";
import { command, step, autoThrowType, earliestRelease } from "../qb/js/sim/engine.js";
import { freshSnap } from "../qb/js/sim/oracle.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { APART, TRAIL, trailOff } from "../qb/js/sim/after-catch.js";

const COVERS = ["cover3", "cover1", "cover2", "cover4"];
const setup = (i) => {
  const concept = "verts";
  return { seed: 700 + i * 17, knobs: KNOBS, los: 30, ballX: FIELD_WIDTH / 2, dir: i % 2 ? -1 : 1, down: 1, togo: 10, formation: "gunDoubles", concept, kill: concept, coverage: COVERS[i % COVERS.length], auto: true, motion: null };
};
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function toCatch(i, pick) {
  const s = freshSnap(setup(i));
  const r = pick(s);
  if (!r) return null;
  let thrown = false;
  for (let n = 0; n < 900 && s.phase !== "dead" && s.phase !== "yac"; n++) {
    if (!thrown && s.phase === "live" && s.t >= Math.max(earliestRelease(s), s.drop.setTime)) thrown = command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) });
    step(s);
  }
  return s.phase === "yac" && s.catchKind === "complete" && !s.struggle ? s : null;
}

// A caught checkdown under four verticals, with the defense sent far away
// so the carry lasts.
function staged(i = 0) {
  for (let j = i; j < i + 120; j++) {
    const s = toCatch(j, (q) => q.byRole.rb);
    if (!s) continue;
    const c = s.byId[s.carrier];
    s.defense.forEach((d, n) => Object.assign(d, { x: 3 + n * 4.5, y: c.y - 28, vx: 0, vy: 0, blockedUntil: 0, down: 0 }));
    return { s, c };
  }
  throw new Error("no catch");
}
const run = (s, secs) => {
  const end = s.t + secs;
  while (s.t < end - 1e-6 && s.phase === "yac" && !s.struggle) step(s);
};
const facing = (p, c) => (Math.cos(p.facing) * (c.x - p.x) + Math.sin(p.facing) * (c.y - p.y)) / gap(p, c);

function without(o, key, fn) {
  o[key] = false;
  try { return fn(); } finally { o[key] = true; }
}

test("linemen with nobody to block pull up while late holds are kept", () => {
  const { s } = staged();
  assert.ok(s.solid && s.lateHolds);
  const line = s.offense.filter((p) => p.pos === "OL");
  run(s, 1);
  const at = line.map((p) => ({ x: p.x, y: p.y }));
  run(s, 1.5);
  line.forEach((p, k) => assert.ok(gap(p, at[k]) < 0.5, `${p.id} moved ${gap(p, at[k]).toFixed(1)} yd`));
});

// Two receivers on the same side of the carrier. The nearest they come.
function pair(spots) {
  const { s, c } = staged();
  const [a, b, ...rest] = s.receivers.filter((p) => p !== c && p.route.run);
  rest.forEach((o, i) => Object.assign(o, { x: 4, y: c.y - 15 - i * 4, vx: 0, vy: 0 }));
  Object.assign(c, { x: 15, vx: 0, vy: 5 });
  [a, b].forEach((p, i) => Object.assign(p, { x: c.x + spots[i][0], y: c.y + spots[i][1], vx: 0, vy: spots[i][2], facing: Math.PI / 2 }));
  let least = 99;
  for (let n = 0; n < 150 && s.phase === "yac"; n++) {
    step(s);
    if (n > 30) least = Math.min(least, gap(a, b));
  }
  return { least, slots: [a.afterCatch.slot, b.afterCatch.slot] };
}

test("two receivers working off one shoulder take separate spots", () => {
  for (const spots of [[[6, 2, 0], [10, 4, 0]], [[8, 8, 5], [12, 9, 5]]]) {
    const was = without(APART, "on", () => pair(spots));
    const now = pair(spots);
    assert.ok(was.least < 2, `shared spot: ${was.least.toFixed(2)} yd`);
    assert.ok(now.least > 2.5, `came within ${now.least.toFixed(2)} yd`);
    assert.deepEqual(now.slots, [0, 1]);
  }
});

test("a chaser far behind four nearer ones eases off whatever his rank", () => {
  const { s, c } = staged();
  Object.assign(c, { x: 26, y: 60, vx: 0, vy: 8 });
  run(s, 0.5);
  s.defense.forEach((d, n) => {
    Object.assign(d, { x: 20 + n, y: c.y - (n < 4 ? 10 : n === 4 ? 35 : 40), vx: 0, vy: 7, down: 0 });
    Object.assign(d.chase, { rank: n < 4 ? 5 + n : n - 4, eta: n < 4 ? 20 : 12, roll: 0, eased: false });
  });
  const d = s.defense[4];
  assert.ok(without(TRAIL, "byGap", () => !trailOff(s, d, c, 0, 1, 8, 1 / 60)));
  assert.ok(trailOff(s, d, c, 0, 1, 8, 1 / 60) && d.chase.eased);
  assert.ok(trailOff(s, d, c, 0, 1, 8, 1 / 60), "stays eased");
  // With the men ahead of him gone he chases again.
  for (const o of s.defense.slice(0, 3)) o.down = 1;
  assert.ok(!trailOff(s, d, c, 0, 1, 8, 1 / 60));
});

test("a drifting receiver keeps his facing until he reads the catch", () => {
  const { s, c } = staged();
  const r = s.receivers.find((p) => p !== c && p.route.run && p.escortT !== s.t);
  Object.assign(r, { x: c.x < FIELD_WIDTH / 2 ? c.x + 24 : c.x - 24, y: c.y + 6, vx: 0, vy: 1.5, facing: -1.2, faceTarget: null });
  step(s);
  assert.ok(s.t - s.yacStart < r.afterCatch.read);
  step(s);
  assert.ok(Math.abs(r.facing + 1.2) < 0.05, `turned to ${r.facing}`);
});
