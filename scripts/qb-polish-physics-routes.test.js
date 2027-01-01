// Receivers on the measured body (qb/js/sim/route-run.js): planned breaks,
// prediction, readiness, comebacks, spacing and the edges of the field.
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, predictRoute, routeReady, autoThrowType, outOfBounds } from "../qb/js/sim/engine.js";
import { RUN, runOn, relayRoute, runStep, settleBreak } from "../qb/js/sim/route-run.js";
import { timeToCover, curveS0 } from "../qb/js/sim/players.js";
import { ROUTES } from "../qb/js/sim/routes.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH, HASH_LEFT, HASH_RIGHT } from "../qb/js/sim/field.js";

const knobs = { ...KNOBS, rushTime: 50 };
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const speed = (p) => Math.hypot(p.vx, p.vy);

function snap(o = {}) {
  const s = createSnap({ seed: 7, knobs, los: 30, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "dagger", kill: "verts", coverage: "cover1", auto: true, ...o });
  command(s, { type: "snap" });
  assert.equal(s.physics, 2);
  s.rushers = [];
  return s;
}
// One receiver on `key`, the others clearing out.
function solo(key, o = {}, play = {}) {
  const routes = { f1: key, f2: "block", b1: "block", b2: "block", rb: "block", ...(play.routes || {}) };
  const s = snap({ ...o, customPlay: { name: "Test", family: "dropback", reads: ["f1"], ...play, routes } });
  return { s, r: s.receivers.find((p) => p.route.key === key) };
}
function until(s, t, each) {
  while (s.phase === "live" && s.t < t - 1e-9) {
    step(s);
    if (each) each();
  }
}
const readyAt = (s, r) => {
  while (s.phase === "live" && s.t < 6 && !routeReady(r)) step(s);
  return s.t;
};

test("planned breaks match where and when he breaks", () => {
  for (const key of ["dig", "out", "post", "corner", "curl", "hitch", "slant", "deepCross"]) {
    const { s, r } = solo(key);
    assert.ok(r.breaks.length, `${key} has a break`);
    const plan = { ...r.breaks[0] };
    assert.equal(r.brk, r.breaks[0]);
    assert.ok(plan.brakeT <= plan.t && plan.t <= plan.doneT && plan.t <= 6);
    assert.ok(["speed", "square", "stop"].includes(plan.kind) && ["sharp", "round"].includes(plan.style));
    assert.equal(r.route.pts.length, ROUTES[key].pts.length, "the drawn waypoints keep their count");
    until(s, plan.t + 0.4);
    const b = r.breaks[0];
    assert.ok(b.made && b.off == null, `${key} made`);
    assert.ok(Math.abs(b.t - plan.t) < 0.15, `${key} broke at ${b.t}, planned ${plan.t}`);
    assert.ok(gap(b, plan) < 0.8, `${key} broke ${gap(b, plan).toFixed(2)} yd from the plan`);
    assert.notEqual(r.brk, b);
  }
});

test("breaks follow a moved window and a skipped sit; coverage-dependent ones are covert", () => {
  const { s, r } = solo("shallow", { coverage: "cover3" });
  const sit = r.breaks.find((b) => b.kind === "stop");
  assert.ok(sit && sit.covert, "a sit against zone is covert");
  until(s, 1);
  const L = r.route.run.legs[r.route.run.legs.length - 1];
  r.route.pts[L.i] = { ...r.route.pts[L.i], x: L.bx + 2 };
  relayRoute(r);
  const moved = r.breaks.find((b) => b.kind === "stop" && b.off == null);
  assert.ok(moved && Math.abs(moved.x - (L.bx + 2)) < 1.2, "the plan follows the window");
  runOn(r);
  assert.ok(moved.off != null, "the skipped sit is off");
  until(s, moved.t + 0.5);
  assert.equal(r.status, "route");

  const man = solo("shallow").r;
  assert.ok(man.breaks.filter((b) => b.idx >= 1).every((b) => b.covert), "what follows a window is covert");
  assert.ok(solo("stick", { coverage: "cover3" }).r.breaks.every((b) => b.covert), "a route that converts is covert");
  assert.ok(solo("out").r.breaks.every((b) => !b.covert));
});

test("prediction lands where he will be", () => {
  for (const key of ["dig", "curl", "post", "flat", "go", "wheel", "quickOut"]) {
    const { s, r } = solo(key);
    for (const t of [1, 2, 3]) {
      until(s, t);
      if (r.status !== "route") break;
      const at = predictRoute(r, 0.9, s);
      until(s, t + 0.9);
      if (r.status === "route") assert.ok(gap(at, r) < 0.3, `${key}@${t}: ${gap(at, r).toFixed(2)} yd off`);
    }
  }
});

test("deep in-breakers and curls open before the break and break on time", () => {
  for (const [key, by] of [["dig", 3.1], ["daggerDig", 3.4], ["curl", 3.4]]) {
    const { s, r } = solo(key, { coverage: "cover3" });
    const b = r.breaks[0].t;
    assert.ok(b < by, `${key} breaks at ${b}`);
    const lead = b - readyAt(s, r);
    assert.ok(lead > 0.3 && lead < 0.75, `${key} ready ${lead.toFixed(2)} s early`);
  }
});

test("an early throw keeps the break he still runs", () => {
  for (const key of ["dig", "curl"]) {
    const { s, r } = solo(key, { coverage: "cover3" });
    const b0 = r.breaks[0];
    until(s, b0.t - 0.6);
    command(s, { type: "look", id: r.id });
    assert.ok(command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) }));
    let pre = null;
    while (s.phase === "live" || s.phase === "air") {
      if (s.phase === "air") pre = { x: r.x, y: r.y };
      step(s);
    }
    assert.ok(pre && s.catchInfo, `${key}: thrown`);
    assert.equal(r.breaks[0].off, null, `${key}: break kept`);
    assert.ok(r.breaks[0].made, `${key}: break run`);
    assert.ok(gap(pre, s.ball.aim) < 1.5, `${key}: ${gap(pre, s.ball.aim).toFixed(2)} yd from the lead`);
  }
});

test("short hitches sit; a deep stop comes back and out to a thrown ball", () => {
  const after = (key, thrown) => {
    let back = 0;
    let out = 0;
    const n = 8;
    for (let seed = 1; seed <= n; seed++) {
      const { s, r } = solo(key, { seed, coverage: "cover3" });
      const side = r.route.side;
      if (thrown) {
        const b = r.breaks[0];
        const at = predictRoute(r, b.t + 1, s, { thrown: true });
        back += b.y - at.y;
        out += (at.x - b.x) * side;
        continue;
      }
      let top = null;
      until(s, r.breaks[0].t + 1.05, () => {
        if (!top || r.y > top.y) top = { x: r.x, y: r.y };
      });
      back += top.y - r.y;
      out += (r.x - top.x) * side;
    }
    return { back: back / n, out: out / n };
  };
  const hitch = after("hitch", false);
  assert.ok(hitch.back < 0.5, `hitch came back ${hitch.back.toFixed(2)}`);
  const curl = after("curl", true);
  assert.ok(curl.back > 0.5 && curl.back < 1.6, `curl came back ${curl.back.toFixed(2)}`);
  assert.ok(curl.out > 0.6, `curl drifted ${curl.out.toFixed(2)} outside`);
});

test("a wheel gets upfield and is ready once he has turned up", () => {
  for (const seed of [3, 8]) {
    const s = snap({ seed, formation: "aceTwins", concept: "overWheel", kill: "overWheel" });
    const r = s.receivers.find((p) => p.route.key === "wheel");
    const t = readyAt(s, r);
    assert.ok(t < s.lastBeat, `ready at ${t.toFixed(2)}`);
    assert.ok(r.y - s.los > RUN.wheelUp - 0.5 && r.vy > 0.8 * speed(r), "turned up");
    // Late enough for a back who sells the fake first.
    until(s, 3.3);
    assert.ok(r.y - s.los > 7, `${(r.y - s.los).toFixed(1)} yd deep at 3.3 s`);
  }
});

test("the verticals a shot play reads run harder", () => {
  const depth = (reads) => {
    const { s, r } = solo("go", { coverage: "cover3" }, { family: "pa", drop: "paShot", reads, routes: { b1: "dig" } });
    until(s, 3.5);
    return { r, d: r.y - s.los };
  };
  const shot = depth(["f1", "b1"]);
  const plain = depth(["b1"]);
  assert.ok(shot.r.route.run.shot && !plain.r.route.run.shot);
  assert.ok(shot.d > plain.d + 1.5, `${shot.d.toFixed(1)} against ${plain.d.toFixed(1)}`);
});

test("routes stay in the field and don't loop, from both hashes and in the red zone", () => {
  const keys = ["dig", "out", "post", "corner", "curl", "comeback", "slant", "deepCross", "shallow", "flat", "sail", "wheel", "outUp", "sluggo", "whip", "glance"];
  keys.forEach((key, i) => {
    const los = [35, 90, 96][i % 3];
    const { s, r } = solo(key, { los, togo: Math.min(10, 100 - los), ballX: i % 2 ? HASH_LEFT : HASH_RIGHT, coverage: i % 2 ? "cover3" : "cover1" });
    let h = null;
    let turned = 0;
    until(s, 6, () => {
      assert.ok(!outOfBounds(r), `${key} left the field`);
      if (speed(r) > 2.5 && r.status === "route") {
        const a = Math.atan2(r.vy, r.vx);
        if (h !== null) turned += Math.atan2(Math.sin(a - h), Math.cos(a - h));
        h = a;
      } else h = null;
    });
    assert.ok(Math.abs(turned) < 4, `${key} turned ${turned.toFixed(1)} rad`);
  });
});

test("mesh runners cross without running through each other", () => {
  for (const seed of [1, 2, 3]) {
    const s = snap({ seed, formation: "gunBunch", concept: "mesh", kill: "mesh" });
    const rs = s.receivers.filter((p) => p.route.run);
    let near = 9;
    until(s, 4, () => {
      if (s.t < 1) return;
      for (let i = 0; i < rs.length; i++) for (let j = i + 1; j < rs.length; j++) near = Math.min(near, gap(rs[i], rs[j]));
    });
    assert.ok(near > 0.8, `seed ${seed}: ${near.toFixed(2)} yd apart`);
  }
});

test("settling keeps the time he stopped", () => {
  for (const key of ["hitch", "curl", "comeback"]) {
    const { s, r } = solo(key, { coverage: "cover3" });
    while (s.phase === "live" && s.t < 6 && !r.breaks[0].made) step(s);
    const { t, brakeT, doneT } = r.breaks[0];
    while (s.phase === "live" && s.t < 6.5 && r.status !== "settled") step(s);
    assert.equal(r.status, "settled");
    assert.ok(s.t > t + 0.2, `${key} settles after his stop`);
    const b = r.breaks[0];
    assert.ok(b.settled);
    assert.deepEqual([b.t, b.brakeT, b.doneT], [t, brakeT, doneT], `${key} keeps its times`);
    settleBreak(r, s.t + 1);
    assert.equal(b.t, t);
  }
  // A stop made earlier on the route isn't the one he settles at.
  const { r } = solo("out");
  const earlier = { ...r.breaks[0], kind: "stop", t: 2, brakeT: 1.2, doneT: 2.5, made: true };
  r.breaks = [earlier];
  r.route.run.k = r.route.run.legs.length - 1;
  settleBreak(r, 2.5);
  assert.deepEqual([earlier.t, earlier.brakeT, earlier.doneT, earlier.settled], [2, 1.2, 2.5, false]);
});

test("the helpers the renderer runs a copy of a route with stay exported", () => {
  for (const f of [runStep, relayRoute, timeToCover, curveS0]) assert.equal(typeof f, "function");
  const { s, r } = solo("shallow", { coverage: "cover3" });
  until(s, 0.8);
  const run = r.route.run;
  const kept = JSON.stringify([run.legs, r.breaks]);
  const g = { x: run.x0, y: run.y0, vx: 0, vy: 0, attrs: r.attrs, route: { pts: r.route.pts, idx: 0, run: { ...run, sits: false, k: 0 } } };
  relayRoute(g);
  assert.ok(g.route.run.legs.every((L) => L.end !== "sit"));
  assert.equal(JSON.stringify([run.legs, r.breaks]), kept, "his own plan is untouched");
  const c = { x: r.x, y: r.y, vx: r.vx, vy: r.vy, attrs: r.attrs, fatigue: r.fatigue, held: 1, faceTarget: null, startAt: r.startAt, route: { pts: r.route.pts, idx: r.route.idx, run: { ...run, legs: g.route.run.legs, sits: false } } };
  for (let i = 1; i <= 60; i++) {
    runStep(c, s.t + i / 60, 1 / 60);
    c.x += c.vx / 60;
    c.y += c.vy / 60;
  }
  assert.ok(Number.isFinite(c.x) && gap(c, r) > 2);
});

test("after the catch the others run on, with or without p.kin", () => {
  const play = (seed, kin) => {
    const { s, r } = solo("dig", { seed, coverage: "cover3" }, { routes: { b1: "go", b2: "go" } });
    if (!kin) for (const p of [...s.offense, ...s.defense]) p.kin = null;
    until(s, r.breaks[0].t - 0.3);
    command(s, { type: "look", id: r.id });
    command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) });
    while (s.phase === "live" || s.phase === "air") step(s);
    if (s.phase !== "yac" || s.carrier !== r.id) return null;
    const o = s.receivers.find((p) => p.route.key === "go");
    const y0 = o.y;
    while (s.phase === "yac" && s.t < s.yacStart + 0.8) step(s);
    return { ran: (o.y - y0) / (s.t - s.yacStart), at: s.receivers.map((p) => [p.x, p.y]) };
  };
  let seed = 1;
  let a = play(seed, true);
  while (!a && seed < 10) a = play(++seed, true);
  assert.ok(a, "a catch");
  assert.ok(a.ran > 5, `he carries on downfield at ${a.ran.toFixed(1)} yd/s`);
  assert.deepEqual(play(seed, false), a);
});
