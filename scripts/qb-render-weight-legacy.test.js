"use strict";

// The helpers that spare the older animation path garbage
// (qb/js/gameday/legacy-math.js, legacy-pose.js, rig.js) give the same
// numbers as the code they stand in for.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const qb = path.join(__dirname, "..", "qb");
const load = (file) => import(pathToFileURL(path.join(qb, file)).href);

let math, rig, target;
test.before(async () => {
  [math, rig, target] = await Promise.all(["js/gameday/legacy-math.js", "js/gameday/rig.js", "js/gameday/legacy-pose.js"].map(load));
});

test("hypot2 and hypot3 give Math.hypot's numbers", () => {
  let s = 7;
  const next = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s / 4294967296 - 0.5) * 10 ** ((s % 7) - 3); };
  for (let i = 0; i < 2000; i++) {
    const a = next(), b = next(), c = next();
    assert.ok(Object.is(math.hypot2(a, b), Math.hypot(a, b)));
    assert.ok(Object.is(math.hypot3(a, b, c), Math.hypot(a, b, c)));
  }
  for (const [a, b, c] of [[0, 0, 0], [-0, 0, -0], [NaN, 1, 2], [1, NaN, 2], [1, 2, NaN], [Infinity, NaN, 1], [0, -0, 3]]) {
    assert.ok(Object.is(math.hypot2(a, b), Math.hypot(a, b)));
    assert.ok(Object.is(math.hypot3(a, b, c), Math.hypot(a, b, c)));
  }
});

test("solveInto writes the joints solve() makes", () => {
  const o = rig.basePose(), p = { x: 3, y: 40, facing: 0.7 }, b = { h: 1.05, w: 1.2 };
  const into = rig.solve(o, p, b, 1.1);
  Object.assign(o, { pitch: 0.5, roll: 0.1, twist: 0.3, fall: 0.4, headYaw: 0.2, carries: 0.5 });
  o.hands[1] = [0.4, 0.1, 1.5];
  assert.equal(rig.solveInto(into, o, p, b, 1.1, p.x, p.y), into);
  assert.deepEqual(into, rig.solve(o, p, b, 1.1));
});

test("vector helpers give the numbers of the sums they replace", () => {
  const unit = (v) => { const l = Math.sqrt(v[0] * v[0] + v[1] * v[1] + v[2] * v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
  for (const v of [[0.3, -1.2, 2.5], [0, 0, 0], [-4, 0.01, 0.7]]) {
    assert.deepEqual(math.unit3(...v), unit(v));
    const o = math.v3();
    assert.equal(math.unitInto(o, ...v), o);
    assert.deepEqual(o, unit(v));
    const n = unit([1, 2, -0.5]), d = v[0] * n[0] + v[1] * n[1] + v[2] * n[2];
    assert.deepEqual(math.square3(...v, n), unit([v[0] - n[0] * d, v[1] - n[1] * d, v[2] - n[2] * d]));
    assert.deepEqual(math.set3(o, ...v), v);
  }
});

test("apartSegs never parts segments that are within the gap", () => {
  let s = 11;
  const next = () => { s = (Math.imul(s, 1103515245) + 12345) >>> 0; return (s / 4294967296 - 0.5) * 4; };
  const pt = () => [next(), next(), next()];
  const at = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  let apart = 0;
  for (let i = 0; i < 300; i++) {
    const p1 = pt(), q1 = pt(), p2 = pt(), q2 = pt(), ox = next(), oy = next(), gap = 0.8;
    if (!math.apartSegs(p1, q1, p2, q2, ox, oy, gap)) continue;
    apart++;
    for (let u = 0; u <= 10; u++) for (let w = 0; w <= 10; w++) {
      const a = at(p1, q1, u / 10), b = at(p2, q2, w / 10);
      assert.ok(Math.hypot(a[0] - b[0] - ox, a[1] - b[1] - oy, a[2] - b[2]) > gap);
    }
  }
  assert.ok(apart > 20);
});

test("the reused target pose starts over as a new base pose", () => {
  const S = target.createTarget();
  const o = target.resetTarget(S);
  Object.assign(o, { pitch: 1, kind: "run", engaged: true, reach: 0.5, handTarget: {}, free: true, helmet: {} });
  target.setPair(o.feet, 1, 2, 3, 4, 5, 6);
  assert.deepEqual(o.feet, [[1, 2, 3], [4, 5, 6]]);
  o.hands = [[0, 0, 0], [0, 0, 0]];
  assert.equal(target.resetTarget(S), o);
  const fresh = rig.basePose();
  for (const k of Object.keys(fresh)) assert.deepEqual(o[k], fresh[k], k);
  for (const k of ["reach", "handTarget", "free", "helmet"]) assert.equal(o[k], undefined, k);
});
