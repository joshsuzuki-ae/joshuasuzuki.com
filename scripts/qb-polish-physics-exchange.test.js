// Handoffs, run blocking and the carry on the measured body
// (qb/js/sim/mesh.js, run-block.js, run-carry.js).
import test from "node:test";
import assert from "node:assert/strict";
import { DT, createSnap, command, step } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH, GOAL_OPP } from "../qb/js/sim/field.js";
import { RUN_TYPES, runOutlook } from "../qb/js/sim/run-game.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { MESH, TRACKS, planMesh, meshStep, meshDone } from "../qb/js/sim/mesh.js";
import { RUNBLOCK, SCHEMES } from "../qb/js/sim/run-block.js";
import { CARRY } from "../qb/js/sim/run-carry.js";

const RUNS = Object.keys(RUN_TYPES);
const COVERS = ["cover3", "cover1", "cover2", "cover4", "cover1Blitz", "cover6"];
const speed = (p) => Math.hypot(p.vx, p.vy);
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const median = (a) => [...a].sort((x, y) => x - y)[Math.floor(a.length / 2)];

function make(i, extra = {}) {
  return createSnap({ seed: 300 + i * 37, knobs: KNOBS, los: 40, ballX: FIELD_WIDTH / 2, dir: i % 2 ? -1 : 1, down: 1, togo: 10, formation: "aceTwins", concept: "zoneRun", kill: "stick", runType: RUNS[i % RUNS.length], coverage: COVERS[(i >> 1) % COVERS.length], auto: true, motionRate: 0, ...extra });
}
function live(s) {
  command(s, { type: "snap" });
  assert.equal(s.phase, "live");
  return s;
}
function finish(s, each) {
  for (let n = 0; n < 900 && s.phase !== "dead"; n++) {
    step(s);
    if (each) each(s);
  }
  assert.equal(s.phase, "dead");
  return s;
}
function show(s, yards, each) {
  const run = yards === undefined ? s.run : { ...s.run, yards: Math.min(yards, GOAL_OPP - s.los) };
  const film = createRunFilm(s, run);
  for (let n = 0; n < 900; n++) {
    const done = film.step(DT);
    if (each) each(s, film);
    if (done) break;
  }
  assert.ok(film.done, "the film ends inside the 15 s the app gives it");
  assert.equal(s.phase, "dead");
  return film;
}

test("every run the model knows has a track and a blocking scheme", () => {
  for (const run of RUNS) {
    assert.ok(SCHEMES[run], run);
    for (const table of Object.values(TRACKS)) assert.ok(table[run], run);
  }
  for (const o of [MESH, RUNBLOCK, CARRY]) assert.ok(!Object.isFrozen(o));
});

test("the back takes the handoff at speed beside the quarterback and carries through", () => {
  for (const [formation, lo, hi, t0, t1] of [["gunDoubles", 3.1, 4.5, 1.0, 1.35], ["aceTwins", 4.2, 5.6, 1.25, 1.55]]) {
    const vs = [];
    const ts = [];
    for (let i = 0; i < 12; i++) {
      const runType = RUNS.filter((r) => r !== "draw")[i % 5];
      const s = live(make(i, { formation, runType }));
      const rb = s.byRole.rb;
      const planned = { ...s.mesh };
      assert.equal(planned.kind, "handoff");
      assert.equal(planned.given, null);
      assert.ok(planned.t0 < planned.t && planned.t < planned.t1);
      finish(s);
      assert.equal(s.mesh.given, true);
      assert.ok(Math.abs(s.mesh.t - planned.t) < 0.02, "handed off when planned");
      assert.ok(apart(rb, planned) < 0.1, "and where planned");
      const gap = apart(rb, s.qb);
      assert.ok(gap > 0.78 && gap < 1.02, `${formation} ${runType}: ${gap.toFixed(2)} yd apart`);
      const v = speed(rb);
      vs.push(v);
      ts.push(s.mesh.t);
      const q0 = { x: s.qb.x, y: s.qb.y };
      let least = Infinity;
      let out = 0;
      show(s, 6, () => {
        if (s.t - s.mesh.t < 0.5) least = Math.min(least, speed(rb));
        out = Math.max(out, apart(s.qb, q0));
      });
      assert.ok(least > v - 0.8, `${formation} ${runType}: ${v.toFixed(1)} to ${least.toFixed(1)} yd/s out of the mesh`);
      assert.ok(out > 1.5, `the quarterback carries out ${out.toFixed(1)} yd`);
      assert.ok(s.carryOut.t1 > s.carryOut.t0);
    }
    const v = median(vs);
    const t = median(ts);
    assert.ok(v > lo && v < hi, `${formation}: ${v.toFixed(2)} yd/s at the exchange`);
    assert.ok(t > t0 && t < t1, `${formation}: exchange at ${t.toFixed(2)} s`);
  }
});

test("the line blocks by scheme and records it", () => {
  const kinds = {};
  const flow = {};
  for (const runType of RUNS) {
    kinds[runType] = {};
    const moved = [];
    for (let i = 0; i < 8; i++) {
      const s = live(make(i, { runType, formation: i % 2 ? "gunDoubles" : "ucDoubles" }));
      const side = s.mesh.side;
      assert.ok(s.runFit.jobs.length >= 9);
      const line = s.offense.filter((p) => p.pos === "OL");
      const x0 = line.map((p) => p.x);
      let at2 = null;
      const watch = () => {
        if (at2 === null && s.t >= 2) at2 = line.reduce((a, p, k) => a + (p.x - x0[k]) * side, 0) / line.length;
      };
      finish(s, watch);
      show(s, 8, watch);
      moved.push(at2);
      for (const b of s.blocks) {
        assert.ok(["run", "double", "pull", "climb", "stalk"].includes(b.kind), b.kind);
        assert.ok(s.byId[b.by] && s.byId[b.on]);
        assert.ok(b.t1 !== null && b.t1 >= b.t0);
        kinds[runType][b.kind] = (kinds[runType][b.kind] || 0) + 1;
        if (b.kind === "double") assert.ok(s.blocks.some((o) => o !== b && o.kind === "double" && o.on === b.on && o.t0 === b.t0), "two men on a double team");
      }
    }
    flow[runType] = median(moved);
    assert.ok(kinds[runType].run > 8, `${runType} blocks`);
    assert.ok(kinds[runType].climb > 0 && kinds[runType].stalk > 0, `${runType}: climbs and stalk blocks`);
  }
  assert.ok(kinds.insideZone.double >= 8 && kinds.duo.double >= 8, "double teams");
  assert.ok(kinds.power.pull >= 4 && kinds.counter.pull > kinds.power.pull, "pullers on gap runs");
  assert.ok(!kinds.insideZone.pull && !kinds.wideZone.pull);
  assert.ok(flow.wideZone > flow.insideZone + 0.8 && flow.insideZone > 1, `flow ${flow.wideZone.toFixed(1)} and ${flow.insideZone.toFixed(1)}`);
  assert.ok(flow.insideZone > flow.power + 0.8, `power flows ${flow.power.toFixed(1)}`);
});

test("the film ends on the rolled spot without a jump", () => {
  const cases = [[40, -4], [40, -2], [40, 0], [40, 1], [40, 5], [40, 11], [40, 24], [30, 45], [30, 70], [8, 92], [98, 2], [99, 1], [99, -3], [97, 2], [2, -4], [1, 0], [3, 6]];
  cases.forEach(([los, yards], i) => {
    const formation = ["aceTwins", "gunDoubles", "iPro", "gunTrips"][i % 4];
    const s = finish(live(make(i, { los, togo: Math.min(10, 100 - los), formation, ballX: i % 2 ? 23.6 : 29.75 })));
    const all = [...s.offense, ...s.defense];
    const before = JSON.stringify(s.result);
    const prev = all.map((p) => [p.x, p.y]);
    let jump = 0;
    const rb = s.byRole.rb;
    let jolt = 0;
    let v = [rb.vx, rb.vy];
    const film = show(s, yards, () => {
      if (!s.struggle && s.phase !== "dead") jolt = Math.max(jolt, Math.hypot(rb.vx - v[0], rb.vy - v[1]));
      v = [rb.vx, rb.vy];
      all.forEach((p, k) => {
        const d = Math.hypot(p.x - prev[k][0], p.y - prev[k][1]);
        assert.ok(Number.isFinite(d) && Number.isFinite(p.facing));
        jump = Math.max(jump, d);
        prev[k] = [p.x, p.y];
      });
    });
    assert.equal(JSON.stringify(s.result), before);
    assert.ok(jump < 0.3, `${yards} from ${los}: a step of ${jump.toFixed(2)} yd`);
    assert.ok(jolt < 0.5, `${yards} from ${los}: the carrier's velocity jumps ${jolt.toFixed(2)} yd/s`);
    assert.ok(rb.x > 1 && rb.x < FIELD_WIDTH - 1);
    if (los + yards >= GOAL_OPP) return assert.ok(rb.y >= GOAL_OPP, "into the end zone");
    assert.ok(Math.abs(rb.y - (los + (yards || -0.5))) < 0.05, `${yards} from ${los}: ended at ${(rb.y - los).toFixed(2)}`);
    assert.ok(film.arrivedT !== null && apart(s.byId[film.tackler], rb) < 1.05, `${yards} from ${los}: tackled`);
    assert.equal(s.tackle.by, film.tackler);
    if (yards <= 12) assert.ok(film.t < 6);
  });
});

test("long runs can reach the sideline and stay in bounds", () => {
  let edge = 99;
  for (let i = 0; i < 12; i++) {
    const s = finish(live(make(i, { runType: "wideZone", los: 30, ballX: 29.75, dir: 1 })));
    show(s, 50, () => {
      edge = Math.min(edge, s.byRole.rb.x, FIELD_WIDTH - s.byRole.rb.x);
    });
    assert.ok(Math.abs(s.byRole.rb.y - 80) < 0.05);
    for (const m of s.moves) assert.ok(m.t1 > m.t0 && !(m.kind === "stiff" && m.side > 0));
  }
  assert.ok(edge > 1 && edge < 8, `nearest the sideline ${edge.toFixed(1)} yd`);
});

test("the blocking leaves the model's read of the box alone", () => {
  for (let i = 0; i < 6; i++) {
    const s = live(make(i, { formation: "iPro" }));
    const mean = runOutlook(s).mean;
    finish(s);
    assert.ok(Math.abs(s.run.outlook.mean - mean) < 1e-9);
    assert.ok(Math.abs(runOutlook(s).mean - mean) < 1e-9);
  }
  const a = finish(live(make(3)));
  const b = finish(live(make(3)));
  show(a);
  show(b);
  assert.deepEqual(a.blocks, b.blocks);
  assert.equal(a.byRole.rb.x, b.byRole.rb.x);
  assert.deepEqual(structuredClone(a.runFit), a.runFit, "plain data");
});

test("kills, protection, an early give and a throwaway on a called run", () => {
  const k = make(1, { concept: "stick", kill: "zoneRun", formation: "gunDoubles" });
  command(k, { type: "kill" });
  finish(live(k));
  assert.equal(k.result.kind, "run");
  assert.ok(speed(k.byRole.rb) > 2.5 && apart(k.byRole.rb, k.qb) < 1.05);
  show(k);

  const p = make(2);
  command(p, { type: "maxProtect" });
  finish(live(p));
  assert.equal(p.result.kind, "run");
  show(p);

  const g = live(make(4));
  for (let n = 0; n < 20; n++) step(g);
  command(g, { type: "give" });
  finish(g);
  assert.ok(Math.abs(g.handoffT - g.mesh.at) < 0.02, "an early give waits for the mesh");

  const w = live(make(5));
  for (let n = 0; n < 50; n++) step(w);
  assert.ok(command(w, { type: "throwAway" }));
  finish(w);
  assert.notEqual(w.result.kind, "run");
  assert.equal(w.mesh.given, false);
  assert.ok(w.blocks.every((b) => b.t1 !== null));
});

test("other gives still play, on either body", () => {
  let played = 0;
  for (let i = 0; i < 10 && played < 4; i++) {
    const s = finish(live(make(i, { concept: "rpoStick", kill: "rpoStick", formation: "gunTrips", runType: undefined })));
    if (!s.run) continue;
    played++;
    const film = show(s, 5);
    assert.ok(film.arrivedT !== null && film.t > 0.75);
    if (s.physics === 1) assert.ok(!s.runFit);
  }
  assert.ok(played > 0);

  // The earlier picture, whatever body the snap has.
  const old = finish(live(make(6)));
  old.physics = 1;
  old.runFit = null;
  const film = show(old, 5);
  assert.ok(film.arrivedT !== null);

  // The mesh calls stay open to other plays.
  const o = live(make(7));
  o.runFit = null;
  o.drop = { ...o.drop, run: false, mesh: 1 };
  planMesh(o, 1);
  assert.equal(o.mesh.kind, "rpo");
  for (let n = 0; n < 50; n++) {
    o.t += DT;
    meshStep(o, o.byRole.rb, DT);
  }
  assert.ok(speed(o.byRole.rb) > 0.5);
  meshDone(o, true);
  assert.equal(o.mesh.given, true);
  o.phase = "dead";
  o.run = { runType: "insideZone", side: 1, yards: 6 };
  show(o);
  assert.ok(o.blocks.some((b) => b.kind !== "pass"));
});

test("bodies stay apart before the tackle", () => {
  let stacked = 0;
  for (let i = 0; i < 12; i++) {
    const s = live(make(i, { formation: "aceTwins" }));
    const all = [...s.offense, ...s.defense];
    const held = new Map();
    let worst = 0;
    const watch = () => {
      if (s.struggle) return;
      for (let a = 0; a < all.length; a++) for (let b = a + 1; b < all.length; b++) {
        const key = a * 32 + b;
        const t = apart(all[a], all[b]) < 0.4 ? (held.get(key) || 0) + DT : 0;
        held.set(key, t);
        worst = Math.max(worst, t);
      }
    };
    finish(s, watch);
    show(s, 8, watch);
    if (worst >= 0.5) stacked++;
  }
  assert.ok(stacked <= 1, `${stacked} of 12 runs had two men in one spot`);
});

test("carry-outs differ from snap to snap and the back's pace keeps changing", () => {
  const peaks = new Set();
  let level = 0;
  for (let i = 0; i < 10; i++) {
    const runType = RUNS.filter((r) => r !== "draw")[i % 5];
    const s = finish(live(make(i, { formation: i < 5 ? "aceTwins" : "gunDoubles", runType })));
    const rb = s.byRole.rb;
    const vs = [];
    let peak = 0;
    show(s, 12, () => {
      if (rb.y < s.los) vs.push(speed(rb));
      peak = Math.max(peak, speed(s.qb));
    });
    peaks.add(peak.toFixed(1));
    let longest = 0;
    for (let a = 0; a < vs.length; a += 3) {
      let lo = vs[a];
      let hi = vs[a];
      let b = a;
      while (b + 1 < vs.length && Math.max(hi, vs[b + 1]) - Math.min(lo, vs[b + 1]) <= 0.15) {
        b++;
        lo = Math.min(lo, vs[b]);
        hi = Math.max(hi, vs[b]);
      }
      longest = Math.max(longest, (b - a) * DT);
    }
    if (longest >= 0.45) level++;
  }
  assert.ok(peaks.size >= 5, `only ${peaks.size} different carry-out speeds`);
  assert.ok(level <= 1, `${level} of 10 backs held one pace to the line`);
});
