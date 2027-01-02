"use strict";

// Who is drawn blocking (qb/gfx/anim/pairs/cover/, layers/runblock/cover.js).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "gfx/anim", file)).href);
const DT = 1 / 60;
const M = {};
test.before(async () => {
  const files = { read: "pairs/runblock/read.js", find: "pairs/runblock/find.js", rep: "pairs/fight/rep/read.js", pair: "pairs/runblock/index.js", hold: "pairs/cover/hold.js", scene: "layers/runblock/scene.js", director: "pairs/director.js", approaches: "pairs/approaches/index.js", rig: "pairs/rig.js" };
  for (const [k, f] of Object.entries(files)) M[k] = await load(f);
});

function field(more = {}) {
  const man = (id, pos, x, y, o = {}) => ({ id, label: id.slice(2), pos, side: id[0] === "o" ? "O" : "D", x: 25 + x, y: 40 + y, vx: 0, vy: 0, facing: id[0] === "o" ? 1.57 : -1.57, home: { x: 25 + x, y: 40 + y }, block: pos === "OL" ? { rusherId: null } : null, ...o });
  const offense = [man("o_QB", "QB", 0, -6), man("o_LT", "OL", -3, -1), man("o_LG", "OL", -1, -1), man("o_RG", "OL", 1, -1), man("o_RT", "OL", 3, -1), man("o_X", "WR", 8, 4)];
  const defense = ["d_LE", "d_LDT", "d_RDT", "d_RE"].map((id, i) => man(id, "DL", -3 + 2 * i, -0.1, { rush: { phase: "engaged", blockerId: offense[i + 1].id, move: "power", winT: 5, engagedT: 1, shedAt: 6 } }));
  defense.forEach((d, i) => (offense[i + 1].block = { rusherId: d.id, engaged: true }));
  const s = { physics: 2, phase: "live", t: 2, los: 40, ballX: 25, togo: 10, drop: {}, setup: { seed: 7 }, offense, defense, qb: offense[0], ball: { state: "held" }, blocks: defense.map((d) => ({ by: d.rush.blockerId, on: d.id, t0: 0.6, t1: null, kind: "pass" })), ...more };
  s.byId = Object.fromEntries([...offense, ...defense].map((p) => [p.id, p]));
  return s;
}
const spec = (s, a, b) => ({ kind: "block", sim: { state: () => s, a: s.byId[a], b: s.byId[b], scale: 1 } });
const locked = (s) => s.defense.filter((d) => d.rush.phase === "engaged").map((b) => ({ a: s.byId[b.rush.blockerId], b }));

test("an RPO whose line fires out is run blocking from the snap through the throw", () => {
  const s = field({ drop: { rpo: true }, rpoRun: { fam: "rpo", side: 1, line: true } });
  for (const r of s.blocks) r.kind = "run";
  s.blocks.push({ by: "o_LT", on: "d_LDT", t0: 1, t1: null, kind: "double" });
  assert.ok(M.read.calledRun(s) && M.read.tracked(s) && M.read.runRecord(s, s.blocks[4]));
  assert.ok(M.pair.isRunBlock(spec(s, "o_LG", "d_LDT")) && !M.rep.isPassRep(spec(s, "o_LG", "d_LDT")));
  Object.assign(s, { phase: "air", throwInfo: { t: 1.9 } });
  assert.ok(M.read.runBlocking(s) && M.read.tracked(s) && M.find.runPlay(s));
  delete s.rpoRun.line;
  assert.ok(!M.read.calledRun(s) && !M.read.runBlocking(s), "without the flag nothing changes");
});

test("protection on a called screen is a rep, unless the rusher is behind or the hold too short", () => {
  const s = field({ t: 0.5, screen: { kind: "rb", side: 1, targetId: "o_X", ol: ["o_RT"], stalk: [], releaseAt: 1.2 } });
  s.byId.o_RT.screenBlock = { engaged: null, released: false };
  assert.ok(M.rep.isPassRep(spec(s, "o_LG", "d_LDT")) && M.rep.isPassRep(spec(s, "o_RT", "d_RE")));
  s.t = 1.05;
  assert.ok(!M.rep.isPassRep(spec(s, "o_RT", "d_RE")), "about to release");
  s.byId.d_LDT.y = s.byId.o_LG.y - 0.9;
  assert.ok(!M.rep.isPassRep(spec(s, "o_LG", "d_LDT")), "behind him");
  const got = M.hold.createCover().step(s, locked(s), {}).map((q) => q.a.id);
  assert.deepEqual(got, ["o_LT", "o_RG"]);
});

test("after the throw pairs hold on and let go one at a time, but not a defender running off", () => {
  const s = field(), C = M.hold.createCover(), host = { age: () => 1 }, ends = {};
  C.step(s, locked(s), host);
  Object.assign(s, { phase: "air", throwInfo: { t: 2 } });
  s.ball.target = { x: 30, y: 70 };
  for (let i = 0; i < 240; i++) {
    s.t += DT;
    if (s.t >= 2.7) for (const d of s.defense) d.rush.phase = "free";
    if (s.t > 2.8) { s.byId.d_LE.vy = 8; s.byId.d_LE.y += 8 * DT; }
    for (const q of C.step(s, locked(s), host)) ends[q.a.id] = s.t;
  }
  const t = ["o_LG", "o_RG", "o_RT"].map((id) => ends[id]).sort();
  assert.ok(t[0] > 3 && t[2] < 5.9, `held to ${t}`);
  assert.ok(t[2] - t[0] > 0.3, "staggered");
  assert.ok(ends.o_LT < 3.1, `let the runner go at ${ends.o_LT}`);
});

test("a held pair lets go once it moves off together or the defender is driven backward", () => {
  const held = (vx, vy) => {
    const s = field(), C = M.hold.createCover(), host = { age: () => 1 };
    C.step(s, locked(s), host);
    Object.assign(s, { phase: "air", throwInfo: { t: 2 } });
    s.ball.target = { x: 30, y: 70 };
    let n = 0;
    for (let i = 0; i < 90; i++) {
      s.t += DT;
      if (s.t >= 2.7) for (const d of s.defense) d.rush.phase = "free";
      if (s.t > 2.8) for (const p of [...s.offense.slice(1, 5), ...s.defense]) { p.vx = vx; p.vy = vy; p.x += vx * DT; p.y += vy * DT; }
      n = C.step(s, locked(s), host).length;
    }
    return n;
  };
  assert.ok(held(0.3, 0) >= 2);
  assert.equal(held(3, 0), 0);
  assert.equal(held(0, 2), 0);
});

test("a lineman near the carrier picks up a free defender from the front, never one about to tackle", () => {
  const run = (more, def = {}) => {
    const s = field({ phase: "yac", carrier: "o_X", throwInfo: { t: 1 }, blocks: [], ...more });
    for (const d of s.defense) { d.rush.phase = "free"; d.y += 20; }
    Object.assign(s.byId.o_RT, { x: 28, y: 43 }); Object.assign(s.byId.d_RE, { x: 27.5, y: 44, ...def });
    const C = M.hold.createCover();
    let got = [];
    for (let i = 0; i < 20; i++) { s.t += DT; got = C.step(s, [], {}); }
    return got;
  };
  const got = run({});
  assert.equal(got.length, 1);
  assert.equal(got[0].cover.why, "pick");
  assert.equal(run({ breakdowns: [{ id: "d_RE", t0: 1.5, t1: 4 }] }).length, 0);
  assert.equal(run({}, { facing: 1.57 }).length, 0, "not from behind");
  assert.equal(run({}, { vy: 4, facing: 1.57 }).length, 0, "not one running off");
});

test("free linemen reach for a free defender and lead a screen in a blocking posture", () => {
  const read = (s, id) => {
    const W = M.scene.createScene(), items = [...s.offense, ...s.defense].map((p) => ({ p, x: p.x, y: p.y, pose: { kind: "run" } }));
    if (!M.scene.readScene(W, { play: s, ctx: {}, items })) return null;
    const it = W.byId.get(id);
    return M.scene.blocker(W, it.p) ? M.scene.readBlocker(W, M.scene.createRead(), it, 0, 0, null, "") : null;
  };
  const s = field({ blocks: [], screen: { kind: "rb", side: 1, targetId: "o_X", ol: ["o_RT"], stalk: [], releaseAt: 1.2, releasedAt: 1.2 } });
  assert.equal(read(s, "o_RT").mode, "convoy");
  assert.equal(read(s, "o_RT").chip, 0, "a rusher let through is left alone");
  assert.equal(read(s, "o_LG"), null);
  s.t = 2.5; s.phase = "yac"; s.carrier = "o_X"; s.yacStart = 2.4;
  assert.ok(read(s, "o_RT").chip > 0.5);
  const r = field({ blocks: [], drop: { shovel: 1 }, rpoRun: { fam: "shovel", side: 1, line: true }, conflictId: "d_RE" });
  assert.ok(read(r, "o_LG").chip > 0.5);
  const R = read(r, "o_RT");
  assert.ok(!R.chip || R.foe.p.id !== "d_RE", "the read defender is spared");
});

test("a skipped run keeps its recorded contact, and replayed blocks ease in quickly", async () => {
  await M.approaches.init();
  const s = field({ t: 1, phase: "yac", run: { runType: "duo" }, carrier: "o_X", yacStart: 0.9, handoffT: 0.9, drop: { run: true }, runFit: { runType: "duo", side: 1, t0: 0, jobs: [] } });
  for (const r of s.blocks) Object.assign(r, { kind: "run", t0: 1.1 });
  for (const d of s.defense) d.rush.phase = "free";
  const C = M.director.createSession(M.approaches.APPROACHES.keyed, { lone: true, sets: true, between: true, fade: 0.3, cover: true });
  const pose = (id) => { const p = s.byId[id], P = new M.rig.Pose("lineman"); return P.shift([p.x, p.y, 0]); };
  for (let i = 0; i < 60; i++) { s.t += DT; C.update({ state: s, dt: DT, frame: { steadyEye: true } }, pose); }
  const at = (t) => C.update({ state: { ...s, t, phase: "yac", tape: {} }, dt: DT, replay: true, frame: {} }, pose);
  Object.assign(s, { t: 4, phase: "dead", result: { kind: "run", yards: 5, oob: true } });
  const e = at(1.25).get("o_LG");
  assert.ok(e && e.kind === "block", "contact before the skip is kept");
  assert.ok(e.w > 0.95, `weight ${e && e.w} after 0.15 s`);
  assert.equal(at(3).get("o_LG"), undefined);
});
