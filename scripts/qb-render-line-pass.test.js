"use strict";

// The visible grapple in pass protection (qb/gfx/anim/pairs/fight/rep/).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "gfx/anim/pairs", file)).href);
const DT = 1 / 60;
const M = {};
test.before(async () => {
  [M.rep, M.rig, M.body, M.mate, M.set, M.show] = await Promise.all(["fight/rep/index.js", "rig.js", "body.js", "fight/rep/mate.js", "fight/set.js", "fight/rep/pass-show.js"].map(load));
});

const mid = (P) => [(P.p[1][0] + P.p[5][0]) / 2, (P.p[1][1] + P.p[5][1]) / 2];
const chest = (P) => [0, 1, 2].map((c) => (P.p[8][c] + P.p[18][c]) / 2);
const d3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const wrap = (a) => Math.atan2(Math.sin(a), Math.cos(a));

function stage({ move = "power", seed = 1, vy = -1.5, x = 21.5, plain = false, flip = false, id = "b" } = {}) {
  const A = { x, y: 40, vx: 0, vy, yaw: Math.PI / 2 }, B = { x, y: flip ? 39.1 : 40.9, vx: 0, vy, yaw: -Math.PI / 2 };
  const rush = plain ? { phase: "engaged", blockerId: "a", edge: false, winT: 9, engagedT: 0 } : { phase: "engaged", blockerId: "a", edge: false, move, winSide: 1, shedAt: 8, winT: 8, hip: 0, onT: 0 };
  const a = { id: "a", label: "RG", pos: "OL", x: A.x, y: A.y, block: { rusherId: id, engaged: true } }, b = { id, pos: "DL", x: B.x, y: B.y, rush };
  const c0 = { id: "c", label: "C", pos: "OL", x: x - 1.6, y: 40, block: { rusherId: "z" } };
  const s = { phase: "live", t: 0, los: 42, togo: 10, ballX: 20, setup: { seed }, qb: { x: 20, y: 35 }, offense: [a, c0], defense: [b], blocks: [{ by: "a", on: id, t0: 0, t1: null, kind: "pass" }] };
  if (plain) s.screen = {}; else s.pocket = {};
  const spec = { kind: "block", builds: ["lineman", "lineman"], seed, a: A, b: B, edge: false, out: -1, sim: { state: () => s, a, b, scale: 1 }, shedIn: () => 9 };
  const c = M.rep.rep(spec);
  let out = null;
  const run = (secs, each) => {
    for (let i = 0; i < Math.round(secs * 60); i++) {
      s.t += DT;
      for (const [m, p] of [[A, a], [B, b]]) { p.x = m.x += m.vx * DT; p.y = m.y += m.vy * DT; }
      c0.y = a.y; s.qb.y += vy * DT;
      c.step(A, B, out);
      if (each) each(c.poses, i);
    }
  };
  return { c, A, B, a, b, s, run, end: (how) => { out = how; } };
}

test("a held rusher shows on half his blocker and they trade blows from the start", () => {
  for (const move of ["power", "inside", "swim", "speed"]) {
    const g = stage({ move });
    let ang = 0, n = 0, gap = 0, on = 0, hands = 0, lo = 9, hi = -9;
    g.run(1.5, ([A, B], i) => {
      if (i < 20) return;
      const p = mid(A), q = mid(B);
      const off = wrap(Math.atan2(q[1] - p[1], q[0] - p[0]) - Math.atan2(p[1] - g.s.qb.y, p[0] - g.s.qb.x));
      ang += Math.abs(off); n++; gap += d3(chest(A), chest(B));
      lo = Math.min(lo, off); hi = Math.max(hi, off);
      if (i % 5) return;
      for (const [X, Y] of [[A, B], [B, A]]) {
        const caps = M.body.capsules(Y).filter((c) => c.group === "core" || c.group === "arm");
        for (const h of X.grip) { hands++; if (M.body.deepest([{ a: h, b: h, r: 0 }], caps).depth > -0.14) on++; }
      }
    });
    assert.ok(g.c.moves.length >= 3, `${move}: ${g.c.moves.join()}`);
    assert.ok(!g.c.quiet);
    assert.ok(ang / n > 0.5 && ang / n < 1.25, `${move}: ${(ang / n).toFixed(2)} rad off the sightline`);
    assert.ok(hi - lo > 0.15, `${move}: worked across ${hi - lo}`);
    assert.ok(gap / n < 0.85, `${move}: chests ${gap / n} apart`);
    assert.ok(on / hands > 0.85, `${move}: ${on / hands} of hands on`);
  }
});

test("meeting jolts the blocker", () => {
  const g = stage({ vy: 0 });
  let top = -9, z0 = 0;
  g.run(0.3, ([A], i) => { if (!i) z0 = A.p[1][2]; top = Math.max(top, A.p[1][2] - z0); });
  assert.ok(top > 0.05, `lifted ${top}`);
});

test("the rusher answers a second blocker", () => {
  const g = stage({ vy: 0 });
  const mate = M.mate.mateOf(g.b);
  mate.side = 1;
  g.run(0.5);
  const B = g.c.poses[1].p[1];
  const H = M.set.createSet({ seed: 3 }).step({ x: B[0] - 0.8, y: B[1] - 0.3, vx: 0, vy: 0, yaw: 0.4, foes: [], around: [] }).clone();
  Object.assign(mate, { P: H, w: 1, beat: 1 });
  let push = 0;
  g.run(0.6, (_, i) => { mate.beat = Math.max(0, 1 - i / 20); push = Math.max(push, mate.push); });
  assert.ok(mate.on > 0.7, `on ${mate.on}`);
  assert.ok(push > 0.5, `push ${push}`);
  g.c.dispose();
  assert.equal(mate.on, 0);
  M.mate.dropMate(g.b);
});

test("releases after the throw are staggered and short screen holds stay sound", () => {
  const holds = new Set();
  for (let seed = 1; seed < 8; seed++) {
    const g = stage({ seed });
    g.run(0.6); g.s.phase = "air"; g.run(0.7);
    holds.add(g.c.holdFor.release.toFixed(2));
  }
  assert.ok(holds.size >= 3, [...holds].join());
  for (const flip of [false, true]) {
    const g = stage({ plain: true, flip, vy: -2.5 });
    let was = null, worst = 0;
    const each = (poses) => {
      const now = poses.map((P) => P.p[1].slice());
      for (const P of poses) for (const j of [1, 6, 10, 14, 20, 24]) assert.ok(P.p[j].every(Number.isFinite));
      if (was) for (const k of [0, 1]) worst = Math.max(worst, d3(now[k], was[k]));
      was = now;
    };
    g.run(0.25, each); g.end("release"); g.run(0.5, each);
    assert.ok(worst < 0.15, `${worst} yd in a frame`);
  }
});

test("a pair held on after the throw keeps fighting", () => {
  const g = stage({ vy: -0.5 });
  g.run(1);
  g.s.phase = "air"; g.run(0.7);
  g.b.rush.phase = "free"; g.s.blocks[0].t1 = g.s.t;
  const before = g.c.moves.length;
  g.run(1.5);
  assert.ok(g.c.moves.length - before >= 3, `${g.c.moves.length - before} exchanges`);
  const [A, B] = g.c.poses;
  const caps = M.body.capsules(A).filter((c) => c.group === "core" || c.group === "arm");
  assert.ok(B.grip.some((h) => M.body.deepest([{ a: h, b: h, r: 0 }], caps).depth > -0.14), "still holding on");
  g.end("release"); g.run(0.6);
  assert.equal(g.c.move, "release");
});

test("a rusher drifts onto his side on the way in and is shown there", () => {
  const g = stage({ vy: 0 });
  const b = { id: "d2", pos: "DL", x: 21.7, y: 41.6, rush: { ...g.b.rush, phase: "approach" } };
  g.s.defense = [b]; g.s.byId = { a: g.a, d2: b };
  const moves = [];
  M.show.leadIn(g.s, 1, () => false, (id, on, at, dx, dy) => moves.push([id, on, dx, dy]));
  assert.equal(moves.length, 1);
  assert.ok(Math.hypot(moves[0][2], moves[0][3]) > 0.1);
  const side = M.show.sideOf(g.s, g.a, b);
  b.rush.phase = "engaged"; b.x = 21.6; b.y = 40.9;
  const B = { ...g.B, x: b.x, y: b.y };
  const c = M.rep.rep({ kind: "block", builds: ["lineman", "lineman"], seed: 2, a: g.A, b: B, edge: false, out: -1, sim: { state: () => g.s, a: g.a, b, scale: 1 } });
  for (let i = 0; i < 40; i++) { g.s.t += DT; c.step(g.A, B, null); }
  const p = mid(c.poses[0]), q = mid(c.poses[1]);
  assert.ok(wrap(Math.atan2(q[1] - p[1], q[0] - p[0]) - Math.atan2(p[1] - g.s.qb.y, p[0] - g.s.qb.x)) * side > 0.4);
  moves.length = 0; b.rush.phase = "approach";
  M.show.leadIn(g.s, 1, () => true, () => moves.push(1));
  assert.equal(moves.length, 0);
});
