"use strict";

// Pass-protection reps (qb/gfx/anim/pairs/fight/rep/): travelling feet,
// named rushes, the build to a shed and hand fighting.

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "gfx/anim/pairs", file)).href);
const DT = 1 / 60;
const M = {};
test.before(async () => {
  [M.fight, M.rig, M.body, M.read, M.steps, M.styles, M.way, M.watch, M.set] = await Promise.all(["fight/index.js", "rig.js", "body.js", "fight/rep/read.js", "fight/steps.js", "fight/styles.js", "fight/rep/way.js", "fight/watch.js", "fight/set.js"].map(load));
});

const d2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const chest = (P) => [0, 1].map((c) => (P.p[8][c] + P.p[18][c]) / 2);
const solid = (c) => c.group === "core" || c.group === "head";

// One rep on a stand-in for the simulation. `vy` carries the pair back.
function stage({ move = "power", winSide = 1, shedAt = null, vy = 0, seed = 1, label = "LG", edge = false, kind = "pass" } = {}) {
  const A = { x: 20, y: 40, vx: 0, vy, yaw: Math.PI / 2 }, B = { x: 20, y: 40.95, vx: 0, vy, yaw: -Math.PI / 2 };
  const a = { id: "a", label, x: A.x, y: A.y }, b = { id: "b", x: B.x, y: B.y, rush: { phase: "engaged", blockerId: "a", edge, move, winSide, shedAt, winT: shedAt ?? Infinity } };
  const s = { phase: "live", t: 0, los: 42, togo: 10, setup: { seed }, qb: { x: 20, y: 20 }, defense: [b], blocks: [{ by: "a", on: "b", t0: 0, t1: null, kind }] };
  const spec = { kind: "block", builds: ["lineman", "lineman"], seed, a: A, b: B, edge, out: 1, sim: { state: () => s, a, b, scale: 1 } };
  const c = M.fight.fight(spec);
  const run = (secs, each) => {
    for (let i = 0; i < Math.round(secs * 60); i++) {
      s.t += DT;
      const won = shedAt !== null && s.t >= shedAt;
      if (won) { b.rush.phase = "free"; s.blocks[0].t1 = shedAt; B.vy = -3.5; A.vy = 0; }
      for (const [m, p] of [[A, a], [B, b]]) { p.x = m.x += m.vx * DT; p.y = m.y += m.vy * DT; }
      c.step(A, B, won ? "shed" : null);
      if (each) each(c.poses, i);
    }
  };
  return { c, A, B, a, b, s, spec, run, across: () => chest(c.poses[1])[0] - chest(c.poses[0])[0] };
}

test("a travelling pair keeps up on stepping feet that stay planted", () => {
  for (const vy of [-2, -3.3]) {
    const g = stage({ vy });
    let steps = 0, slide = 0, n = 0, still = 0, longest = 0, was = null;
    g.run(0.4);
    g.run(2, (poses) => {
      const lag = (poses[0].p[1][1] + poses[1].p[1][1]) / 2 - (g.A.y + g.B.y) / 2;
      assert.ok(Math.abs(lag) < 0.5, `lag ${lag}`);
      for (const [k, P] of poses.entries()) {
        if (P.planted[0] && P.planted[1]) { if (k === 0) longest = Math.max(longest, ++still); } else if (k === 0) still = 0;
        for (const S of M.rig.SIDES) {
          if (!was) continue;
          const w = was[k][S.i];
          if (P.planted[S.i] && !w.on) steps++;
          if (P.planted[S.i] && w.on) { slide += d2(P.p[S.ball], w.at) / DT; n++; }
        }
      }
      was = poses.map((P) => M.rig.SIDES.map((S) => ({ on: P.planted[S.i], at: P.p[S.ball].slice() })));
    });
    assert.ok(steps / 4 > 3, `${steps / 4} steps a second`);
    assert.ok(longest * DT < 0.3, `stood for ${longest * DT}`);
    assert.ok(slide / n < 0.1, `slide ${slide / n}`);
  }
});

test("each named rush is played and keeps the bodies apart", () => {
  for (const move of ["speed", "power", "inside", "swim"]) {
    const g = stage({ move, vy: -2.5, edge: move === "speed", shedAt: 2 });
    assert.equal(g.c.rush, move);
    let deep = -1;
    g.run(2.5, (poses, i) => {
      for (const P of poses) for (const j of [1, 6, 10, 14, 20, 24]) assert.ok(P.p[j].every(Number.isFinite));
      if (i % 6 === 0) deep = Math.max(deep, M.body.deepest(M.body.capsules(poses[0]), M.body.capsules(poses[1]), (x, y) => solid(x) && solid(y)).depth);
    });
    assert.ok(g.c.moves.includes(move) || g.c.moves.includes("long"), g.c.moves.join());
    assert.ok(deep < 0.1, `${move} overlap ${deep}`);
  }
});

test("a shed builds on the named hip and the rusher carries his speed out", () => {
  for (const winSide of [1, -1]) {
    const g = stage({ winSide, shedAt: 2.4, vy: -1.5 });
    g.run(1.4);
    assert.ok(!g.c.moves.includes("shed"), "nothing early");
    g.run(0.75);
    assert.equal(g.c.move, "shed");
    assert.ok(g.across() * winSide > 0.2, `on the hip early: ${g.across()}`);
    g.run(0.23);
    assert.ok(g.across() * winSide > 0.4, `on the hip: ${g.across()}`);
    g.run(0.05);
    const y0 = g.c.poses[1].p[1][1];
    g.run(0.2);
    assert.ok((y0 - g.c.poses[1].p[1][1]) / 0.2 > 2, "keeps his speed");
    assert.ok(g.c.holdFor.shed <= 0.2);
  }
});

test("hands strike about once a second in every rep and often hold off the chest", () => {
  let resets = 0, none = 0, off = 0, all = 0, edgeOff = 0, edgeAll = 0;
  const N = 24;
  for (let i = 0; i < N; i++) {
    const edge = i % 2 === 0, g = stage({ seed: 100 + i * 7, edge, move: ["power", "speed", "inside", "power"][i % 4] });
    g.run(2);
    resets += g.c.resets; if (!g.c.resets) none++;
    for (const f of g.c.fits[0]) { all++; const o = f !== "chest" && f !== "high"; if (o) off++; if (edge) { edgeAll++; if (o) edgeOff++; } }
  }
  const rate = resets / (N * 2);
  assert.ok(rate > 0.6 && rate < 1.8, `${rate} re-sets a second`);
  // No rep is left quiet.
  assert.equal(none, 0, `${none} without`);
  assert.ok(off / all > 0.25 && off / all < 0.9, `${off / all} off the chest`);
  assert.ok(edgeOff / edgeAll > off / all, "mostly on the edge");
});

test("other blocks keep the older fight", () => {
  const g = stage({ kind: "run" });
  assert.equal(g.c.rush, undefined);
  assert.ok(!M.read.isPassRep({ ...g.spec, run: true }));
  assert.ok(M.read.isPassRep({}));
  assert.equal(typeof M.steps.createSteps, "function");
  assert.ok(M.styles.BLOCK);
  // A simulation without the new fields still gets a rep.
  const h = stage();
  delete h.b.rush.move; delete h.b.rush.shedAt; delete h.b.rush.winSide; delete h.s.blocks;
  const c = M.fight.fight({ ...h.spec, shedIn: () => 2 - h.s.t });
  assert.ok(M.read.RUSHES.includes(c.rush));
  for (let i = 0; i < 150; i++) { h.s.t += DT; c.step(h.A, h.B, h.s.t > 2 ? "shed" : null); }
  assert.equal(c.move, "shed");
});

test("screens and runs stay out whichever clock they are played on", () => {
  const g = stage();
  g.s.physics = 2;
  assert.ok(M.read.isPassRep(g.spec));
  g.s.screen = { option: true };
  assert.ok(M.read.isPassRep(g.spec), "a screen kept as an option still protects");
  g.s.screen = {};
  assert.ok(!M.read.isPassRep(g.spec));
  delete g.s.screen;
  g.a.screenBlock = { engaged: true };
  assert.ok(!M.read.isPassRep(g.spec));
  delete g.a.screenBlock;
  g.s.drop = { run: true };
  assert.ok(!M.read.isPassRep(g.spec));
});

test("a rusher the simulation carries round is followed round", () => {
  const g = stage({ winSide: 1, shedAt: 2.4 });
  g.b.rush.hip = 0;
  const c = M.fight.fight(g.spec);
  let deep = -1;
  for (let i = 0; i < 170; i++) {
    g.s.t += DT;
    const u = Math.min(1, Math.max(0, (g.s.t - 1.8) / 0.6)), ang = Math.PI / 2 - 1.6 * u;
    g.b.rush.hip = u;
    const x = g.A.x + Math.cos(ang) * 0.9, y = g.A.y + Math.sin(ang) * 0.9 - Math.max(0, g.s.t - 2.4) * 4;
    g.B.vx = (x - g.B.x) / DT; g.B.vy = (y - g.B.y) / DT;
    g.b.x = g.B.x = x; g.b.y = g.B.y = y;
    const won = g.s.t >= 2.4;
    if (won) { g.b.rush.phase = "free"; g.s.blocks[0].t1 = 2.4; }
    c.step(g.A, g.B, won ? "shed" : null);
    if (i === 140) {
      const A = chest(c.poses[0]), B = chest(c.poses[1]);
      assert.ok(B[0] - A[0] > 0.4 && B[1] - A[1] < 0.3, `beside him: ${B[0] - A[0]}, ${B[1] - A[1]}`);
    }
    if (i % 6 === 0) deep = Math.max(deep, M.body.deepest(M.body.capsules(c.poses[0]), M.body.capsules(c.poses[1]), (x, y) => solid(x) && solid(y)).depth);
  }
  assert.ok(deep < 0.1, `overlap ${deep}`);
});

test("feet blended between two poses stay above the turf", async () => {
  const { floorFeet } = await load("fight/rep/floor.js");
  const g = stage({ vy: -2 });
  g.run(0.5);
  const a = g.c.poses[0].twin(), P = a.twin(), S = M.rig.SIDES[0];
  P.shift([0, 0, -0.1]);
  floorFeet(P, a, a, 0.5, "blocker");
  assert.ok(Math.abs(P.p[S.ball][2] - Math.min(a.p[S.ball][2], 0.02 * P.k)) < 0.03, `${P.p[S.ball][2]}`);
});

test("a pair swung round while the quarterback scrambles turns without a jump", () => {
  for (const hip of [undefined, 0]) {
    const g = stage({ winSide: 1, shedAt: 2.4 });
    if (hip !== undefined) g.b.rush.hip = hip;
    const c = M.fight.fight(g.spec);
    let was = null, worst = 0;
    for (let i = 0; i < 170; i++) {
      g.s.t += DT;
      const u = Math.min(1, Math.max(0, (g.s.t - 1.7) / 0.7)), ang = Math.PI / 2 + 2.2 * u;
      const x = g.A.x + Math.cos(ang) * 0.9, y = g.A.y + Math.sin(ang) * 0.9;
      g.B.vx = (x - g.B.x) / DT; g.B.vy = (y - g.B.y) / DT;
      g.b.x = g.B.x = x; g.b.y = g.B.y = y;
      g.s.qb = { x: g.A.x - Math.cos(ang) * 1.8, y: g.A.y - Math.sin(ang) * 1.8, vx: 6, vy: 0 };
      const won = g.s.t >= 2.4;
      if (won) { g.b.rush.phase = "free"; g.s.blocks[0].t1 = 2.4; }
      c.step(g.A, g.B, won ? "shed" : null);
      const now = c.poses.map((P) => P.p[1].slice());
      if (was && i > 5) for (const k of [0, 1]) worst = Math.max(worst, d2(now[k], was[k]));
      was = now;
    }
    assert.ok(worst < 0.2, `${worst} yd in a frame`);
  }
});

test("a quarterback running past a pair about to part does not drag it round", () => {
  for (const winSide of [1, -1]) {
    const g = stage({ winSide, shedAt: 2.4 });
    g.b.rush.hip = 0;
    const c = M.fight.fight(g.spec);
    let was = null, worst = 0;
    for (let i = 0; i < 143; i++) {
      g.s.t += DT;
      const u = Math.min(1, Math.max(0, (g.s.t - 1.9) / 0.45));
      g.s.qb = { x: g.A.x + 1.5 * winSide, y: g.A.y - 2.5 + 5 * u, vx: 0, vy: 0 };
      c.step(g.A, g.B, null);
      const now = c.poses.map((P) => P.p[1].slice());
      if (was && i > 5) for (const k of [0, 1]) worst = Math.max(worst, d2(now[k], was[k]));
      was = now;
    }
    assert.ok(worst < 0.065, `${worst} yd in a frame`);
  }
});

test("once a tackle is made a released rusher goes round his blocker without a shed", () => {
  const g = stage({ shedAt: 2.2 });
  g.run(2);
  assert.equal(g.c.move, "shed");
  const sack = (g) => {
    g.s.qb = { x: 20, y: 36 };
    g.s.byId = { q: g.s.qb };
    g.s.tackle = { t0: g.s.t, by: "c", carrier: "q" };
    g.b.rush.phase = "free"; g.b.rush.shedAt = null; g.s.blocks[0].t1 = g.s.t;
  };
  sack(g);
  assert.equal(g.c.holdFor.release, 0.3);
  g.c.step(g.A, g.B, "release");
  assert.equal(g.c.move, "release");
  // Square on, the simulation runs him through the blocker.
  for (const seed of [1, 2, 3]) {
    const h = stage({ seed, move: "power" });
    h.run(1.2); sack(h);
    h.B.vy = -4;
    let deep = -1;
    for (let i = 0; i < 36; i++) {
      h.s.t += DT; h.b.y = h.B.y += h.B.vy * DT;
      h.c.step(h.A, h.B, "release");
      if (i % 4 === 0) deep = Math.max(deep, M.body.deepest(M.body.capsules(h.c.poses[0]), M.body.capsules(h.c.poses[1]), (x, y) => solid(x) && solid(y)).depth);
    }
    assert.ok(deep < 0.1, `overlap ${deep}`);
  }
});

test("in the shaped pocket the picture underneath sends him by the shoulder shown", async () => {
  const { freedState } = await load("../../../js/gameday/motion.js");
  for (const winSide of [1, -1]) {
    const g = stage({ winSide: -winSide, shedAt: 2.4, edge: true });
    Object.assign(g.b.rush, { hip: 0, onT: 0, side: 1 });
    Object.assign(g.s, { pocket: {}, ballX: 18, offense: [g.a], byId: { a: g.a, b: g.b, h: { x: 21.5, y: 40 } }, qb: { x: 20, y: 34 } });
    g.s.blocks.push({ by: "h", on: "b", t0: 0.5, t1: 1, kind: "double" });
    const read = M.read.createReader(g.spec);
    assert.ok(read.rounds());
    assert.equal(read.helper(), null, "not before he joins");
    g.s.t = 0.6;
    assert.deepEqual(read.helper(), [21.5, 40]);
    g.s.t = 0;
    const c = M.fight.fight(g.spec);
    for (let i = 0; i < 150; i++) {
      g.s.t += DT;
      if (g.s.t > 0.5) g.b.rush.winSide = winSide;
      g.b.rush.hip = Math.min(1, Math.max(0, (g.s.t - 1.8) / 0.6));
      const won = g.s.t >= 2.4;
      if (won) { g.b.rush.phase = "free"; g.s.blocks[0].t1 = 2.4; g.a.down = 0.25 - (g.s.t - 2.4); g.a.block = { rusherId: "b", engaged: false }; }
      c.step(g.A, g.B, won ? "shed" : null);
    }
    assert.ok((chest(c.poses[1])[0] - chest(c.poses[0])[0]) * winSide > 0.3, "follows the side named last");
    assert.ok(freedState(g.s, g.b).by[0] * winSide > 0, "and is drawn going by it");
  }
  // Level with the quarterback, or ridden past him, an outside win goes
  // deep and one inside goes upfield.
  for (const dy of [0, 2]) assert.ok(M.read.shoulderOf(4, dy, -1, false) === -1 && M.read.shoulderOf(4, dy, 1, false) === 1);
  // With the quarterback on the run past him he goes by the side named.
  const g = stage({ winSide: -1, shedAt: 2.4, edge: true, label: "LT" });
  Object.assign(g.b.rush, { hip: 0, onT: 0, side: -1 });
  g.s.qb = { x: 24, y: 43, vx: 0, vy: 0 };
  const read = M.read.createReader(g.spec);
  assert.equal(read.shoulder(0.6), -1);
  g.s.qb.vy = 5;
  assert.equal(read.shoulder(0.6), 1);
  assert.equal(read.shoulder(3), -1, "not while the win is far off");
});

test("a pair sliding across keeps stepping and stays up", () => {
  const g = stage({ move: "speed", edge: true, label: "LT", vy: -1 });
  Object.assign(g.b.rush, { hip: 0, onT: 0 });
  const c = M.fight.fight(g.spec);
  let steps = 0, was = null;
  for (let i = 0; i < 180; i++) {
    g.s.t += DT;
    for (const [m, p] of [[g.A, g.a], [g.B, g.b]]) { m.vx = 2.8; p.x = m.x += m.vx * DT; p.y = m.y += m.vy * DT; }
    c.step(g.A, g.B, null);
    if (i < 30) continue;
    const lag = (c.poses[0].p[1][0] + c.poses[1].p[1][0]) / 2 - g.A.x;
    assert.ok(Math.abs(lag) < 0.5, `lag ${lag}`);
    for (const [k, P] of c.poses.entries()) {
      assert.ok(P.p[1][2] > 0.65 * P.k, `hips at ${P.p[1][2]}`);
      for (const S of M.rig.SIDES) if (was && P.planted[S.i] && !was[k][S.i]) steps++;
    }
    was = c.poses.map((P) => M.rig.SIDES.map((S) => P.planted[S.i]));
  }
  assert.ok(steps / 5 > 3, `${steps / 5} steps a second`);
});

test("RPO pass blocks get a rep, and zone reads and shovels do not", () => {
  const g = stage();
  Object.assign(g.s, { physics: 2, drop: { rpo: true }, rpoRun: { fam: "rpo" }, mesh: { kind: "rpo", t: 0.95, given: null } });
  assert.ok(M.read.isPassRep(g.spec));
  assert.ok(M.fight.fight(g.spec).rush);
  g.s.drop = { rpo: true, shovel: true };
  assert.ok(!M.read.isPassRep(g.spec));
  Object.assign(g.s, { drop: { option: true }, mesh: { kind: "option", t: 1.1 } });
  assert.ok(!M.read.isPassRep(g.spec));
});

// A back running through the pair at `ang` radians off straight upfield,
// `off` yards to the side of its middle, reaching it at 1.5 s. Unless
// `known`, the rep sees him only as a neighbour.
function runPast({ ang = 0, off = 0.1, v = 6, shedAt = null, known = true, seed = 1 } = {}) {
  const g = stage({ seed, shedAt });
  const ux = Math.sin(ang), uy = Math.cos(ang), mx = 20 - uy * off, my = 40.45 + ux * off;
  const rb = { id: "rb", pos: "RB", x: mx - ux * v * 1.5, y: my - uy * v * 1.5, vx: ux * v, vy: uy * v };
  g.a.pos = "OL"; g.b.pos = "DL";
  g.s.offense = known ? [g.a, rb] : [g.a];
  const around = () => (Math.hypot(rb.x - g.a.x, rb.y - g.a.y) > 3.2 ? [] : [{ x: rb.x, y: rb.y, r: 0.35, span: { a: [rb.x, rb.y - 0.1, 0], b: [rb.x, rb.y + 0.1, 0], r: 0.25 }, gain: 1.2 }]);
  const c = M.fight.fight({ ...g.spec, around });
  const gapTo = (P) => {
    const a = P.p[1], b = P.p[5], dx = b[0] - a[0], dy = b[1] - a[1];
    const u = Math.min(1, Math.max(0, ((rb.x - a[0]) * dx + (rb.y - a[1]) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(a[0] + dx * u - rb.x, a[1] + dy * u - rb.y);
  };
  const o = { gap: 9, jump: 0, deep: -1, gave: 0, lurch: 0, c, b: g.b };
  let was = null, gave = [0, 0];
  for (let i = 0; i < 168; i++) {
    g.s.t += DT; rb.x += rb.vx * DT; rb.y += rb.vy * DT;
    const won = shedAt !== null && g.s.t >= shedAt;
    if (won) { g.b.rush.phase = "free"; g.s.blocks[0].t1 = shedAt; g.B.vy = -3.5; g.b.y = g.B.y += g.B.vy * DT; }
    c.step(g.A, g.B, won ? "shed" : null);
    const now = c.poses.map((P) => P.p[1].slice());
    for (const k of [0, 1]) {
      o.gap = Math.min(o.gap, gapTo(c.poses[k]));
      if (was && i > 5) o.jump = Math.max(o.jump, d2(now[k], was[k]));
    }
    const by = (M.way.movedBy(g.b) || [0, 0]).slice();
    o.gave = Math.max(o.gave, Math.hypot(by[0], by[1])); o.lurch = Math.max(o.lurch, d2(by, gave)); gave = by;
    if (i % 6 === 0 && !won) o.deep = Math.max(o.deep, M.body.deepest(M.body.capsules(c.poses[0]), M.body.capsules(c.poses[1]), (x, y) => solid(x) && solid(y)).depth);
    was = now;
  }
  o.mid = [(was[0][0] + was[1][0]) / 2, (was[0][1] + was[1][1]) / 2];
  return o;
}

test("a pair makes way for a back running through it and comes back after", () => {
  for (const [ang, off] of [[0, 0.1], [0, -0.2], [0.6, 0], [-0.8, 0.2]]) {
    const o = runPast({ ang, off }), was = runPast({ ang, off, known: false });
    assert.ok(o.gap > 0.35, `gap ${o.gap} at ${ang}`);
    assert.ok(o.gap > was.gap, "more room than for any other neighbour");
    assert.ok(o.jump < 0.08, `${o.jump} yd in a frame`);
    assert.ok(o.deep < 0.1, `overlap ${o.deep}`);
    assert.ok(d2(o.mid, was.mid) < 0.25, `left ${d2(o.mid, was.mid)} off`);
    // Let go as he arrives, neither man jumps.
    const out = runPast({ ang, off, shedAt: 1.4 });
    assert.ok(out.jump < 0.13, `${out.jump} yd in a frame on release`);
  }
  const wide = runPast({ ang: 0.3, off: 2.5 }), alone = runPast({ ang: 0.3, off: 2.5, known: false });
  assert.deepEqual(wide.mid, alone.mid, "a back going wide is left alone");
});

test("a back's way out of a play fake is foreseen without touching the snap", async () => {
  const [E, { KNOBS }] = await Promise.all([load("../../../js/sim/engine.js"), load("../../../js/sim/knobs.js")]);
  const s = E.createSnap({ seed: 7, knobs: { ...KNOBS, rushTime: 50 }, los: 35, ballX: 26.67, dir: 1, down: 1, togo: 10, formation: "aceTwins", concept: "overWheel", kill: "overWheel", coverage: "cover3", auto: true });
  E.command(s, { type: "snap" });
  const rb = s.byRole.rb, F = s.playAction;
  assert.equal(F.then, "route");
  for (let n = 0; n < 300 && s.phase === "live" && s.t < F.out - 0.5; n++) E.step(s);
  const a = s.offense.find((p) => p.pos === "OL"), b = s.defense.find((p) => p.rush);
  const read = M.read.createReader({ sim: { state: () => s, a, b, scale: 1 } });
  const before = JSON.stringify([rb.route.run, rb.route.idx, rb.x, rb.y, rb.vx, rb.vy, rb.breaks]);
  const seen = read.passers(rb.x, rb.y, 8).find((o) => o.id === rb.id);
  assert.ok(seen && seen.track);
  assert.equal(JSON.stringify([rb.route.run, rb.route.idx, rb.x, rb.y, rb.vx, rb.vy, rb.breaks]), before);
  const i = 10, at = [seen.track[i * 2], seen.track[i * 2 + 1]];
  for (let n = 0; n < Math.round((i * M.read.AHEAD.h) / DT); n++) E.step(s);
  assert.ok(d2(at, [rb.x, rb.y]) < 0.6, `${d2(at, [rb.x, rb.y])} off`);
  // A replay's live fields are stale.
  s.tape = {};
  assert.ok(read.passers(rb.x, rb.y, 8).every((o) => !o.track));
});

test("a free blocker watches a rusher where he would stand had he not made way", () => {
  const o = runPast({ ang: 0.6, off: 0 }), out = runPast({ ang: 0.6, off: 0, shedAt: 1.4 });
  assert.ok(o.gave > 0.2 && o.lurch < 0.08, `${o.gave} yd, ${o.lurch} in a frame`);
  assert.ok(out.gave > 0.1 && out.lurch < 0.1, `${out.gave} yd, ${out.lurch} in a frame on release`);
  assert.equal(M.way.movedBy(out.b), null, "faded out after release");
  o.c.dispose();
  assert.equal(M.way.movedBy(o.b), null);

  const qb = { id: "q", x: 20, y: 34, pos: "QB" }, p = { id: "c", x: 20, y: 40, pos: "OL", label: "C", block: { engaged: false } };
  const d = { id: "d", x: 21.5, y: 41, pos: "DL", rush: { phase: "engaged", blockerId: "x" } };
  const s = { phase: "live", t: 0, los: 41, ballX: 20, qb, carrier: "q", offense: [qb, p], defense: [d], byId: { q: qb, c: p, d } };
  const stand = (x, y, yaw) => M.set.createSet({ seed: 9 }).step({ x, y, vx: 0, vy: 0, yaw, foes: [], around: [] }).clone();
  const own = stand(20, 40, Math.PI / 2), P = stand(21.5, 41, -Math.PI / 2);
  const shown = new Map([["d", P]]), before = new Map();
  const W = M.watch.createWatch({ scale: 1, build: () => "lineman", seed: () => "s", own: (id, opt = {}) => (id !== "c" || opt.ago ? null : own), busy: () => false, shown, before, edits: new Map(),
    take() {}, let(id) { shown.delete(id); before.delete(id); }, pre() {}, keep() {} });
  const look = (id) => ({ x: s.byId[id].x, y: s.byId[id].y, vx: 0, vy: 0, yaw: Math.PI / 2, set: id === "c", down: false });
  let tick = 0;
  const step = () => { tick++; s.t = tick * DT; W.begin(s, look, tick); W.step(); };
  for (let i = 0; i < 90; i++) step();
  const seen = () => W.sets.get("c").I.foes[0], was = seen();
  M.way.tellMoved(d, [0.4, -0.2]);
  step();
  assert.ok(Math.abs(seen().x - (was.x - 0.4)) < 1e-9 && Math.abs(seen().y - (was.y + 0.2)) < 1e-9);
  assert.equal(seen().P, P, "his hands still go to the body");
});

// How far beside his blocker an interior rusher stands, seen from the
// quarterback, with the simulation already holding him `skew` radians off
// the line from the quarterback.
function exposure({ move, winSide, seed, skew, shedAt = 4, secs = 4 }) {
  const g = stage({ move, winSide, seed, shedAt });
  Object.assign(g.b.rush, { hip: 0, onT: 0, side: winSide });
  Object.assign(g.s, { pocket: {}, ballX: 20, qb: { x: 20, y: 34 } });
  g.b.x = g.B.x = 20 - Math.sin(skew) * 0.95; g.b.y = g.B.y = 40 + Math.cos(skew) * 0.95;
  const c = M.fight.fight(g.spec), o = { sum: 0, n: 0, wide: 0, turn: 0, lo: 9, hi: -9, last: 0 };
  const mid = (P) => (P.p[1][0] + P.p[5][0]) / 2;
  for (let i = 0; i < Math.round(secs * 60) - 2; i++) {
    g.s.t += DT;
    c.step(g.A, g.B, null);
    const [A, B] = c.poses, lat = mid(B) - mid(A);
    o.last = lat;
    if (i < 20 || g.s.t > 2.8) continue;
    const face = Math.atan2(A.p[18][0] - A.p[8][0], -(A.p[18][1] - A.p[8][1])) - Math.PI / 2;
    o.turn = Math.max(o.turn, Math.abs(Math.atan2(Math.sin(face), Math.cos(face))));
    o.sum += Math.abs(lat); o.n++; if (Math.abs(lat) > 0.95) o.wide++;
    o.lo = Math.min(o.lo, lat); o.hi = Math.max(o.hi, lat);
  }
  return o;
}

test("a held rusher shows no more than about half a man until he builds to a win", () => {
  for (const move of ["swim", "speed"]) {
    let sum = 0, n = 0, wide = 0, late = 0, reps = 0;
    for (const winSide of [1, -1]) for (const seed of [1, 2, 3]) {
      const o = exposure({ move, winSide, seed, skew: -0.4 * winSide });
      sum += o.sum; n += o.n; wide += o.wide; late += o.last * winSide; reps++;
      assert.ok(o.turn < 1.4, `${move}: blocker turned ${o.turn} rad`);
      // Square on, the move still carries him across.
      const sq = exposure({ move, winSide, seed, skew: 0, secs: 2.8 });
      assert.ok(sq.hi - sq.lo > 0.15, `${move}: moved only ${sq.hi - sq.lo} yd across`);
    }
    // Shown well enough to be seen past the blocker, and still covered.
    assert.ok(sum / n > 0.4 && sum / n < 0.85, `${move}: ${sum / n} yd beside on average`);
    assert.ok(wide / n < 0.3, `${move}: well beside ${wide / n} of the time`);
    assert.ok(late / reps > 0.45, `${move}: ${late / reps} yd onto the hip at the win`);
  }
  // A win 1.5 s off shows no more than one far off.
  const far = exposure({ move: "swim", winSide: 1, seed: 1, skew: -0.4, shedAt: 8, secs: 2.5 });
  const soon = exposure({ move: "swim", winSide: 1, seed: 1, skew: -0.4, shedAt: 4, secs: 2.5 });
  assert.ok(soon.sum / soon.n < far.sum / far.n + 0.1, `${soon.sum / soon.n} against ${far.sum / far.n}`);
});
