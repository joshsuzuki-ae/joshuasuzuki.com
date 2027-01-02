"use strict";

// The fight inside an engaged run block (qb/gfx/anim/pairs/runblock/fight/).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb/gfx/anim/pairs", file)).href);
let M;
test.before(async () => {
  const [pair, kinds, moves, body, contact] = await Promise.all(["runblock/index.js", "runblock/kinds.js", "runblock/fight/moves.js", "body.js", "index.js"].map(load));
  M = { pair, kinds, moves, body, contact };
});

const mid = (a, b) => a.map((v, i) => (v + b[i]) / 2);
const shoulders = (P) => mid(P.p[8], P.p[18]);
const lean = (P) => { const a = shoulders(P), b = mid(P.p[12], P.p[22]); return (Math.atan2(Math.hypot(a[0] - b[0], a[1] - b[1]), a[2] - b[2]) * 180) / Math.PI; };
const range = (a) => Math.max(...a) - Math.min(...a);
const median = (a) => [...a].sort((x, y) => x - y)[a.length >> 1];
const gap = (X, Y, keep) => -M.body.deepest(X, Y, keep).depth;
const trunks = (x, y) => x.group === "core" && y.group === "core";
const helmets = (x, y) => (x.group === "head" || y.group === "head") && /core|head/.test(x.group) && /core|head/.test(y.group);
const legs = (x, y) => x.group === "leg" && y.group === "leg";
const hand = (x, y) => x.group === "hand" && y.group !== "leg";
const men = () => [{ x: 20, y: 40, vx: 0, vy: 0, yaw: Math.PI / 2 }, { x: 20, y: 41, vx: 0, vy: 0, yaw: -Math.PI / 2 }];
const builds = (tech) => (tech === "stalk" ? ["receiver", "receiver"] : ["lineman", "lineman"]);

test("every technique has hand fighting and jolts, closes and fights", () => {
  for (const [n, tech] of Object.keys(M.kinds.TECH).entries()) {
    for (const name of [...M.moves.POOLS[tech], ...M.moves.OPENERS[tech]]) assert.ok(M.moves.MOVES[name].hand.some((h) => h !== "hold"), `${tech}: ${name}`);
    const [A, B] = men(), c = M.pair.runBlock({ kind: "block", builds: builds(tech), seed: n + 1, a: A, b: B, tech, side: 1 });
    const F = [];
    for (let i = 0; i < 150; i++) {
      c.step(A, B, null);
      const [P, Q] = c.poses, X = M.body.capsules(P), Y = M.body.capsules(Q);
      F.push({ y: shoulders(Q)[1], lb: lean(Q), la: lean(P), x: shoulders(P)[0], ay: shoulders(P)[1], tg: gap(X, Y, trunks), hg: gap(X, Y, helmets), lg: gap(X, Y, legs), ha: gap(X, Y, hand), hb: gap(Y, X, hand) });
    }
    const hit = F.slice(0, 20), held = F.slice(20);
    assert.ok(Math.max(...hit.map((f) => f.y)) - F[0].y > 0.15, `${tech}: defender knocked back`);
    assert.ok(F[0].lb - Math.min(...hit.map((f) => f.lb)) > 5, `${tech}: defender's pads pop up`);
    assert.ok(c.moves.length >= 3, `${tech}: ${c.moves}`);
    const tg = median(held.map((f) => f.tg));
    assert.ok(tg > 0.04 && tg < 0.2, `${tech}: trunks ${tg} apart`);
    assert.ok(held.every((f) => f.ha < 0.06 && f.hb < 0.06), `${tech}: a hand of each man stays on`);
    assert.ok(Math.min(...held.map((f) => f.hg)) > -0.08 && Math.min(...held.map((f) => f.lg)) > -0.08, `${tech}: helmets and legs stay clear`);
    assert.ok(range(held.map((f) => f.lb)) > 10 && Math.hypot(range(held.map((f) => f.x)), range(held.map((f) => f.ay))) > 0.25, `${tech}: the pair keeps moving`);
    assert.ok(median(held.map((f) => f.la)) > 30, `${tech}: blocker leans in`);
  }
});

test("the blow survives the handover into the block", () => {
  const [A, B] = men(), spec = { kind: "block", builds: builds("drive"), seed: 4, a: A, b: B, tech: "drive", side: 1 };
  const first = M.pair.runBlock(spec);
  first.step(A, B, null);
  const enter = [first.poses[0].clone().shift([0, -0.15, 0]), first.poses[1].clone().shift([0, 0.1, 0])];
  const K = M.contact.createContact(M.pair.runBlock, { ...spec, enter });
  const y0 = shoulders(enter[1])[1];
  let far = 0;
  for (let i = 0; i < 24; i++) far = Math.max(far, shoulders(K.step(A, B)[1])[1] - y0);
  assert.ok(far > 0.1, `knocked back ${far}`);
});

test("an RPO pair before the give is a run block, opened to the quarterback but still in front", () => {
  const man = (id, pos, x, y) => ({ id, pos, side: id[0] === "o" ? "O" : "D", x, y, vx: 0, vy: 0, home: { x, y } });
  const offense = [man("o_QB", "QB", 20, 34), man("o_C", "OL", 20, 40)], defense = [man("d_NT", "DL", 20, 41)];
  const s = { phase: "live", t: 0.4, los: 40.5, ballX: 20, dir: 1, drop: { rpo: true, mesh: 0.95 }, setup: {}, rpoRun: { fam: "rpo", side: 1, runType: "duo", line: true }, offense, defense, qb: offense[0], blocks: [{ by: "o_C", on: "d_NT", t0: 0.4, t1: null, kind: "run" }] };
  s.byId = Object.fromEntries([...offense, ...defense].map((p) => [p.id, p]));
  const [A, B] = men(), spec = { kind: "block", builds: builds("drive"), seed: 2, a: A, b: B, sim: { state: () => s, a: offense[1], b: defense[0], scale: 1 } };
  assert.ok(M.pair.isRunBlock(spec));
  assert.ok(M.pair.isRunBlock({ ...spec, sim: { ...spec.sim, state: () => ({ ...s, blocks: [] }) } }), "claimed before any record");
  const c = M.pair.runBlock(spec), across = [];
  for (let i = 0; i < 120; i++) { c.step(A, B, null); if (i > 20) across.push(Math.abs(shoulders(c.poses[1])[0] - shoulders(c.poses[0])[0])); }
  const m = median(across);
  assert.ok(m > 0.15 && m < 0.6, `defender ${m} across the sightline`);
});
