"use strict";

// The second blocker of a double team in pass protection
// (qb/gfx/anim/pairs/fight/double/).

const test = require("node:test");
const assert = require("node:assert/strict");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const load = (file) => import(pathToFileURL(path.join(__dirname, "..", "qb", "gfx/anim/pairs", file)).href);
const DT = 1 / 60, UP = Math.PI / 2;
const M = {};
test.before(async () => {
  [M.set, M.watch, M.mate, M.rig] = await Promise.all(["fight/set.js", "fight/watch.js", "fight/rep/mate.js", "rig.js"].map(load));
});

const stand = (x, y, yaw) => M.set.createSet({ seed: 9 }).step({ x, y, vx: 0, vy: 0, yaw, foes: [], around: [] }).clone();
const flat = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);

// A guard holding a rusher, and a spare center to his left.
function stage({ given = true, at = 25.2 } = {}) {
  const man = (id, side, pos, x, y, o) => ({ id, side, pos, x, y, vx: 0, vy: 0, facing: side === "O" ? UP : -UP, ...o });
  const q = man("q", "O", "QB", 26, 34), a = man("a", "O", "OL", 27, 40, { label: "RG", block: { engaged: true, rusherId: "d" } });
  const c = man("c", "O", "OL", at, 40, { label: "C", block: { engaged: false, rusherId: null, help: true, dbl: given ? "d" : null, dblSide: -1 } });
  const d = man("d", "D", "DL", 27, 41, { rush: { phase: "engaged", blockerId: "a", hip: 0, threat: 0, onT: 0 } });
  const s = { phase: "live", t: 0, los: 41, ballX: 26, pocket: {}, qb: q, carrier: "q", offense: [q, a, c], defense: [d], byId: { q, a, c, d }, blocks: [{ by: "a", on: "d", t0: 0, t1: null, kind: "pass" }] };
  const own = stand(at, 40, UP), shown = new Map([["a", stand(27, 39.9, UP)], ["d", stand(27, 41.3, -UP)]]), before = new Map();
  const W = M.watch.createWatch({ scale: 1, build: () => "lineman", seed: () => "s", own: (id, o = {}) => (id !== "c" || o.ago ? null : own), busy: () => false, shown, before, edits: new Map(),
    take() {}, let(id) { shown.delete(id); before.delete(id); }, pre() {}, keep() {} });
  const look = (id) => { const p = s.byId[id]; return p === q ? null : { x: p.x, y: p.y, vx: p.vx, vy: p.vy, yaw: p.facing, set: p === c, down: false }; };
  let tick = 0, h = [];
  const g = { s, W, c, d, shown, worst: 0 };
  g.go = (n, each) => {
    for (let i = 0; i < n; i++) {
      s.t = ++tick * DT; W.begin(s, look, tick); W.step();
      const P = shown.get("c");
      if (P) {
        h.push([P.p[1].slice(), P.p[6].slice()]);
        if (h.length > 3) h.shift();
        if (h.length === 3) for (const j of [0, 1]) g.worst = Math.max(g.worst, Math.hypot(...[0, 1, 2].map((k) => h[2][j][k] - 2 * h[1][j][k] + h[0][j][k])));
      } else h = [];
      if (each) each(M.mate.mateNow(d), P);
    }
  };
  return g;
}

test("the helper joins early, holds on beside his teammate and keeps shoving", () => {
  const g = stage();
  g.go(40);
  assert.ok(g.W.has("c"), "taken up before 0.8 s");
  let held = 0, beats = 0, peak = 0;
  g.go(150, (m) => { if (m && m.w > 0.8) { held++; beats = Math.max(beats, m.n); peak = Math.max(peak, m.beat); } });
  const m = M.mate.mateNow(g.d);
  assert.ok(held > 90 && beats >= 3 && peak > 0.8, `held ${held}, ${beats} shoves`);
  assert.equal(m.side, 1, "on the blocker's left");
  assert.ok(M.mate.fitted(g.d, "c"));
  const P = g.shown.get("c"), D = g.shown.get("d"), A = g.shown.get("a");
  for (const S of M.rig.SIDES) assert.ok(Math.hypot(...[0, 1, 2].map((k) => P.p[S.hand][k] - D.p[5][k])) < 0.8, "hands on the rusher");
  assert.ok(flat(P.p[1], A.p[1]) > 0.6 && flat(P.p[1], A.p[1]) < 1.8, `beside his teammate at ${flat(P.p[1], A.p[1])}`);
  assert.ok(flat(P.p[1], [g.c.x, g.c.y]) > 0.3, "travels off his spot");

  // Through the throw, then back over his own ground.
  g.s.phase = "air";
  g.go(15);
  assert.ok(M.mate.mateNow(g.d) && M.mate.mateNow(g.d).w > 0.5, "stays on as the ball goes");
  g.go(160);
  assert.ok(!g.W.has("c") && !M.mate.mateNow(g.d), "handed back");
  assert.ok(g.worst < 0.08, `jerk ${g.worst}`);
});

test("he rocks back when the rusher shoves", () => {
  const run = (push) => {
    const g = stage();
    g.go(100);
    const m = M.mate.mateNow(g.d);
    m.on = 1; m.push = push;
    g.go(12);
    const P = g.shown.get("c");
    return flat(P.p[6], g.shown.get("d").p[4]);
  };
  assert.ok(run(1) > run(0) + 0.03);
});

test("a spare lineman finds work, and lets go on a shed or a scramble", () => {
  const g = stage({ given: false });
  g.go(150);
  assert.ok(M.mate.mateNow(g.d) && M.mate.mateNow(g.d).w > 0.8);
  g.d.rush.phase = "free"; g.s.blocks[0].t1 = g.s.t; g.s.byId.a.block.engaged = false;
  g.go(5);
  assert.equal(M.mate.mateNow(g.d), null);
  g.go(90);
  assert.ok(g.worst < 0.1, `jerk ${g.worst}`);

  const r = stage();
  r.go(120);
  assert.ok(M.mate.mateNow(r.d));
  r.s.scramble = { t0: r.s.t };
  r.go(90);
  assert.equal(M.mate.mateNow(r.d), null);
  assert.ok(flat(r.shown.get("c").p[1], [r.c.x, r.c.y]) < 0.5, "back on his spot");
  r.W.reset();
});
