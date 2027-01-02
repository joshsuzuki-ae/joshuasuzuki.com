"use strict";

// The grappling pass-protection rep (qb/gfx/anim/pairs/fight/rep/): staged
// off the quarterback's line of sight, close, hands on, fighting from the
// first contact, and answering a second blocker.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "gfx/anim/pairs", file)).href);
const DT = 1 / 60;
const M = {};
test.before(async () => {
  [M.rep, M.rig, M.body, M.mate, M.set] = await Promise.all(["fight/rep/index.js", "rig.js", "body.js", "fight/rep/mate.js", "fight/set.js"].map(load));
});

const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const mid = (P) => [(P.p[1][0] + P.p[5][0]) / 2, (P.p[1][1] + P.p[5][1]) / 2];
const palm = (P, i) => P.at(M.rig.SIDES[i].hand, M.rig.SIDES[i].palmAt);
const solid = (c) => c.group === "core" || c.group === "head";
// How far a palm is off the other man's trunk or arms.
function off(P, i, O) {
  const p = palm(P, i), s = { a: p, b: p, r: 0 };
  return Math.min(...M.body.capsules(O).filter((c) => c.group === "core" || c.group === "arm").map((c) => -M.body.overlap(s, c).depth));
}

function stage({ move = "power", seed = 1, vy = -1.5, plain = false, screen = null, back = false } = {}) {
  const A = { x: 20, y: 40, vx: 0, vy, yaw: Math.PI / 2 }, B = { x: 20.1, y: back ? 39.1 : 40.9, vx: 0, vy, yaw: -Math.PI / 2 };
  const a = { id: "a", label: "LG", pos: "OL", x: A.x, y: A.y };
  const b = { id: "b", pos: "DL", x: B.x, y: B.y, rush: { phase: "engaged", blockerId: "a", edge: false, shedAt: null, winT: Infinity } };
  const s = { phase: "live", t: 0, los: 42, togo: 10, ballX: 21, setup: { seed }, qb: { x: 20, y: 35 }, defense: [b], offense: [a], byId: { a, b }, blocks: [{ by: "a", on: "b", t0: 0, t1: null, kind: "pass" }] };
  if (!plain) { Object.assign(b.rush, { move, winSide: 1, hip: 0, onT: 0, side: -1 }); s.pocket = {}; }
  if (screen) s.screen = screen;
  const c = M.rep.rep({ kind: "block", builds: ["lineman", "lineman"], seed, a: A, b: B, edge: false, out: 1, around: () => [], sim: { state: () => s, a, b, scale: 1 } });
  const run = (secs, each, how = null) => {
    for (let i = 0; i < Math.round(secs * 60); i++) {
      s.t += DT;
      for (const [m, p] of [[A, a], [B, b]]) { p.x = m.x += m.vx * DT; p.y = m.y += m.vy * DT; }
      c.step(A, B, how);
      if (each) each(c.poses, i);
    }
  };
  return { c, A, B, a, b, s, run };
}

test("a held rusher is shown off the line of sight, close, with hands on", () => {
  for (const [i, move] of ["power", "inside", "swim", "speed"].entries()) {
    const g = stage({ move, seed: 10 + i });
    let ang = 0, n = 0, on = 0, gap = 0, lo = 9, hi = -9, deep = -1;
    g.run(0.3);
    g.run(1.5, ([A, B], f) => {
      const p = mid(A), q = mid(B);
      lo = Math.min(lo, q[0] - p[0]); hi = Math.max(hi, q[0] - p[0]);
      if (f % 5) return;
      ang += Math.abs(Math.atan2(q[0] - p[0], q[1] - p[1])); n++;
      gap += Math.hypot(A.p[1][0] - B.p[1][0], A.p[1][1] - B.p[1][1]);
      for (const [P, O] of [[A, B], [B, A]]) if (off(P, 0, O) < 0.12 && off(P, 1, O) < 0.12) on++;
      deep = Math.max(deep, M.body.deepest(M.body.capsules(A), M.body.capsules(B), (x, y) => solid(x) && solid(y)).depth);
    });
    const deg = (ang / n) * 57.3;
    assert.ok(deg > 20 && deg < 55, `${move}: ${deg} degrees off the sightline`);
    assert.ok(gap / n < 1.35, `${move}: hips ${gap / n} apart`);
    assert.ok(on / (2 * n) > 0.7, `${move}: both hands on ${on / (2 * n)}`);
    assert.ok(hi - lo > 0.15, `${move}: worked only ${hi - lo} across`);
    assert.ok(deep < 0.1, `${move}: overlap ${deep}`);
    assert.ok(g.c.moves.length >= 2, `${move}: ${g.c.moves.join()}`);
    assert.ok(!g.c.quiet);
  }
});

test("meeting jolts the blocker", () => {
  const g = stage({ vy: 0 });
  const zs = [], xs = [];
  g.run(0.45, ([A]) => { zs.push(A.p[6][2]); xs.push(A.p[6][0] - A.p[1][0]); });
  const r = (v) => Math.max(...v) - Math.min(...v);
  assert.ok(r(zs) > 0.08, `head rose ${r(zs)}`);
  assert.ok(r(xs) > 0.1, `head rocked ${r(xs)}`);
});

test("the rusher takes hold of a second blocker and answers his shove", () => {
  const g = stage({ vy: 0 });
  g.run(0.5);
  const [A, B] = g.c.poses, sg = mid(B)[0] > mid(A)[0] ? -1 : 1;
  const x = B.p[4][0] + sg * 0.85, y = B.p[4][1] - 0.75;
  const H = M.set.createSet({ build: "lineman", seed: 3 }).step({ x, y, vx: 0, vy: 0, yaw: Math.atan2(B.p[4][1] - y, B.p[4][0] - x), foes: [], around: [] }).clone();
  const m = M.mate.mateOf(g.b);
  g.run(0.1);
  assert.equal(m.on, 0);
  Object.assign(m, { P: H, w: 1, side: -sg });
  let push = 0;
  g.run(0.8, (_, i) => { m.beat = i > 10 && i < 22 ? 1 : 0; push = Math.max(push, m.push); });
  assert.ok(m.on > 0.7, `hand on helper ${m.on}`);
  assert.ok(push > 0.5, `shove back ${push}`);
  assert.ok(Math.min(off(g.c.poses[1], 0, H), off(g.c.poses[1], 1, H)) < 0.12);
  M.mate.dropMate(g.b);
  g.run(0.5);
  for (const P of g.c.poses) assert.ok(P.p[10].every(Number.isFinite));
});

test("after the throw pairs let go at their own times and keep hold meanwhile", () => {
  const holds = new Set();
  for (let seed = 1; seed <= 6; seed++) {
    const g = stage({ seed, vy: 0 });
    g.run(0.6);
    g.s.phase = "air"; g.b.rush.phase = "free"; g.s.blocks[0].t1 = g.s.t;
    g.run(1.5);
    const [A, B] = g.c.poses;
    assert.ok(Math.min(off(A, 0, B), off(A, 1, B)) < 0.12, "still holding");
    holds.add(g.c.holdFor.release.toFixed(2));
    g.run(0.6, null, "release");
    assert.equal(g.c.move, "release");
  }
  assert.ok(holds.size > 3);
});

test("short holds on a screen and a rusher met from behind stay sound", () => {
  for (const back of [false, true]) {
    const g = stage({ plain: true, back, screen: { kind: "rb", ol: ["a"], releaseAt: 0.5 } });
    g.b.rush.shedAt = 0.5; g.b.rush.winT = 0.5;
    let was = null, jump = 0;
    const watch = (poses) => {
      for (const P of poses) for (const j of [1, 6, 10, 20]) assert.ok(P.p[j].every(Number.isFinite));
      if (was) jump = Math.max(jump, d3(was, poses[1].p[1]));
      was = poses[1].p[1].slice();
    };
    g.run(0.5, watch);
    assert.ok(!g.c.moves.includes("shed"));
    g.b.rush.phase = "free";
    g.run(0.5, watch, "release");
    assert.equal(g.c.move, "release");
    assert.ok(jump < 0.12, `${jump} yd in a frame`);
  }
});

test("a spare lineman beside the pair sends the rusher the other way", () => {
  for (const dx of [-1.2, 1.2]) {
    const g = stage({ vy: 0 });
    g.s.offense.push({ id: "c", pos: "OL", x: 20 + dx, y: 40.3, block: { rusherId: null, help: true } });
    let long = 0, n = 0;
    g.run(0.6, (poses, i) => {
      if (i < 6) return;
      for (const P of poses) for (const S of M.rig.SIDES) { n++; if (d3(P.p[S.arm.a], P.p[S.hand]) > 0.95 * (S.arm.lu + S.arm.ll) * P.k) long++; }
    });
    const [A, B] = g.c.poses;
    assert.ok((mid(B)[0] - mid(A)[0]) * dx < 0, "shown away from the helper");
    assert.ok(long / n < 0.2, `arms locked out ${long / n}`);
  }
});
