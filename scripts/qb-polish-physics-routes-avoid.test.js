// Route runners go round the quarterback and the linemen
// (qb/js/sim/route-avoid.js), and prediction follows them round.
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, predictRoute, autoThrowType } from "../qb/js/sim/engine.js";
import { forecast } from "../qb/js/sim/route-avoid.js";
import { ROUTES } from "../qb/js/sim/routes.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";

const knobs = { ...KNOBS, rushTime: 50 };
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

function snap(formation, concept, coverage, seed = 7) {
  const s = createSnap({ seed, knobs, los: 30, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation, concept, kill: concept, coverage, auto: true });
  command(s, { type: "snap" });
  assert.equal(s.physics, 2);
  return s;
}
const runners = (s) => s.receivers.filter((r) => r.route && r.route.run);

// The closest any route runner comes to the quarterback and to the pocket's bodies.
function closest(s, until = 3.2) {
  let qb = 99;
  let line = 99;
  const rs = runners(s);
  while (s.phase === "live" && s.t < until) {
    step(s);
    if (s.t < 0.2) continue;
    for (const r of rs) {
      qb = Math.min(qb, gap(r, s.qb));
      for (const p of [...s.blockers, ...s.rushers]) line = Math.min(line, gap(r, p));
    }
  }
  return { qb, line };
}

test("a back under center goes round the dropping quarterback", () => {
  for (const [concept, seed] of [["smash", 7], ["dagger", 3], ["verts", 11]]) {
    const s = snap("ucDoubles", concept, "cover1", seed);
    const rb = s.byRole.rb;
    assert.ok(rb.route.run.around, `${concept}: a way round is planned`);
    const c = closest(s);
    assert.ok(c.qb > 0.8, `${concept}: ${c.qb.toFixed(2)} yd from the quarterback`);
    assert.ok(c.line > 0.5, `${concept}: ${c.line.toFixed(2)} yd from a lineman`);
  }
});

test("backs and tight ends go round linemen and rushers", () => {
  for (const [f, concept, cov] of [["gunTrips", "slantFlat", "cover1"], ["gunTrey", "zIn", "cover3"], ["gunTrey", "dagger", "cover1Blitz"], ["gunTrey", "texas", "cover1"]]) {
    const c = closest(snap(f, concept, cov));
    assert.ok(c.line > 0.5, `${concept}: ${c.line.toFixed(2)} yd from a lineman`);
  }
});

test("an angle route keeps its cut on the way round", () => {
  for (const seed of [3, 7, 11]) {
    const rb = snap("tight13", "texas", "cover2", seed).byRole.rb;
    assert.equal(rb.route.key, "angle");
    const cut = rb.breaks.find((b) => b.kind === "square");
    assert.ok(cut && Math.abs(cut.turn) > 1, `seed ${seed}: a square cut`);
  }
});

test("the way round doesn't hang on the checkdown's depth", () => {
  const was = ROUTES.checkdown.pts;
  try {
    for (const pts of [[{ o: -0.5, d: 0 }, { o: -1.5, d: 1.5 }, { o: -6, d: 2 }], [{ o: -0.5, d: 0 }, { o: -1.5, d: 1.5, stop: true }]]) {
      ROUTES.checkdown.pts = pts;
      for (const f of ["ucDoubles", "gunTrips"]) {
        const c = closest(snap(f, "smash", "cover1"));
        assert.ok(c.qb > 0.8 && c.line > 0.5, `${f}: ${c.qb.toFixed(2)} / ${c.line.toFixed(2)} yd`);
      }
    }
  } finally {
    ROUTES.checkdown.pts = was;
  }
});

test("prediction and the lead follow the way round", () => {
  const s = snap("ucDoubles", "smash", "cover1");
  const rb = s.byRole.rb;
  for (const t of [0.8, 1.4, 2]) {
    while (s.t < t) step(s);
    const at = predictRoute(rb, 0.6, s);
    const until = s.t + 0.6;
    while (s.t < until - 1e-9) step(s);
    assert.ok(gap(at, rb) < 0.2, `at ${t}: ${gap(at, rb).toFixed(2)} yd off`);
  }
  const g = snap("ucDoubles", "smash", "cover1");
  const b = g.byRole.rb;
  while (g.t < 1.9) step(g);
  command(g, { type: "look", id: b.id });
  assert.ok(command(g, { type: "throw", id: b.id, throwType: autoThrowType(g, b) }));
  let pre = null;
  let near = 99;
  while (g.phase === "live" || g.phase === "air") {
    if (g.phase === "air") {
      pre = { x: b.x, y: b.y };
      near = Math.min(near, gap(b, g.qb));
    }
    step(g);
  }
  assert.ok(pre && gap(pre, g.ball.aim) < 1.5, "he meets the lead");
  assert.ok(near > 0.6, "and stays off the quarterback");
});

test("looking ahead leaves the pocket as it was", () => {
  const s = snap("gunTrey", "zIn", "cover3");
  // Protection that counts only some rushers keeps them in a Set.
  for (const b of s.blockers) b.block.only = new Set(s.rushers.map((d) => d.id));
  const see = () => JSON.stringify([s.pocket, s.blocks, s.events, s.t, [...s.offense, ...s.defense].map((p) => [p.x, p.y, p.vx, p.vy, p.facing, p.faceTarget, p.rush, p.block, p.kin])]);
  const before = see();
  assert.ok(forecast(s, 30).length > 5);
  assert.equal(see(), before);
});

test("a crosser caught in a defender's hands loses his speed at once", () => {
  const s = snap("gunDoubles", "drive", "cover3");
  const r = s.offense.find((p) => p.routeKey === "shallow");
  while (s.t < 1.9) step(s);
  const v0 = Math.hypot(r.vx, r.vy);
  assert.ok(v0 > 6);
  r.held = 0.45;
  r.contact = { by: r.id, until: s.t + 0.6 };
  const at = predictRoute(r, 0.5, s);
  const until = s.t + 0.5;
  while (s.t < until - 1e-9) step(s);
  const v1 = Math.hypot(r.vx, r.vy);
  assert.ok(v1 < v0 - 4, `${v0.toFixed(1)} to ${v1.toFixed(1)} yd/s in half a second`);
  assert.ok(gap(at, r) < 0.3, `prediction ${gap(at, r).toFixed(2)} yd off`);
});

test("an angle against zone always sits in a window", () => {
  for (const f of ["gunDoubles", "gunTrey"]) for (const cov of ["cover2", "cover3", "cover4"]) for (const seed of [1000, 8919, 16838]) {
    const s = snap(f, "texas", cov, seed);
    const rb = s.byRole.rb;
    while (s.t < 5 && rb.status !== "settled") step(s);
    assert.equal(rb.status, "settled", `${f} ${cov} ${seed}`);
    assert.ok(rb.route.run.sits && rb.route.windowPicked);
  }
});
