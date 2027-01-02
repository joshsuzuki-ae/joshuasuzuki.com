// Line play on RPOs, shovels, quick screens and runs (qb/js/sim/line-engine.js).
import test from "node:test";
import assert from "node:assert/strict";
import { DT, createSnap, command, step, autoThrowType } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { LINE } from "../qb/js/sim/line-engine.js";

const COVERS = ["cover3", "cover1", "cover2", "cover4", "cover1Blitz", "cover6", "fireZone", "cover0"];
const PLAYS = [["rpoSlants", "gunTrips"], ["rpoStick", "gunTrey"], ["rpo", "gunDoubles"], ["shovel", "gunTrey"]];
const FP = { protectionCalls: true, scramble: true, fullCall: true, freeScramble: true, screenRules: true, playerEyes: false };
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;

function snap(i, concept, formation, extra = {}) {
  const s = createSnap({ seed: 900 + i * 71, knobs: KNOBS, los: 35, ballX: FIELD_WIDTH / 2, dir: i % 2 ? -1 : 1, down: 1, togo: 10, formation, concept, kill: concept, coverage: COVERS[i % COVERS.length], auto: true, motion: null, runCredibility: 0.6, ...extra });
  command(s, { type: "snap" });
  assert.equal(s.phase, "live");
  return s;
}
function until(s, t, each) {
  while (s.phase !== "dead" && s.t < t - 1e-6) {
    step(s);
    if (each) each(s);
  }
  return s;
}
const lineOf = (s) => s.offense.filter((p) => p.pos === "OL");
const open = (s) => s.blocks.filter((b) => b.t1 === null && s.byId[b.by].pos === "OL");
const throwFirst = (s) => {
  const r = s.byId[s.reads[0].id];
  return command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) });
};

test("on RPOs and shovels the line fires out and engages from the snap", () => {
  const held = [];
  for (const [concept, formation] of PLAYS) for (let i = 0; i < 6; i++) {
    const s = snap(i, concept, formation, i % 2 ? FP : {});
    assert.equal(s.rpoRun.line, true);
    assert.deepEqual(JSON.parse(JSON.stringify(s.rpoRun)), s.rpoRun, "plain data");
    const line = lineOf(s);
    const y0 = avg(line.map((p) => p.y));
    until(s, 0.7);
    assert.ok(throwFirst(s));
    until(s, 0.95);
    held.push(open(s).length);
    assert.ok(avg(line.map((p) => p.y)) > y0, `${concept}: the line goes forward`);
    let deep = -9, back = 9;
    until(s, 30, () => {
      if (s.phase === "live") for (const p of line) deep = Math.max(deep, p.y - s.los);
      if (s.phase !== "yac" && !s.tackle) for (const p of line) back = Math.min(back, apart(p, s.byRole.rb));
    });
    assert.ok(deep < 1.3, `${concept}: a lineman ${deep.toFixed(2)} yd downfield before the throw`);
    assert.ok(back > 0.5, `${concept}: the back came within ${back.toFixed(2)} of a lineman`);
    const mine = s.blocks.filter((b) => s.byId[b.by].pos === "OL");
    assert.ok(mine.length && Math.min(...mine.map((b) => b.t0)) < 0.55, `${concept}: early contact`);
    for (const b of s.blocks) {
      assert.ok(b.t1 !== null && b.t1 >= b.t0, "every record is closed");
      if (s.byId[b.by].pos === "OL") assert.ok(["run", "double", "climb"].includes(b.kind), b.kind);
      if (concept === "shovel") assert.notEqual(b.on, s.conflictId, "the end read is left alone");
    }
  }
  assert.ok(avg(held) > 3.8, `${avg(held)} linemen engaged at the mesh`);
});

test("pairs held at the handoff carry on into the run", () => {
  let held = 0, kept = 0;
  for (const [concept, formation] of PLAYS) for (let i = 0; i < 4; i++) {
    const s = until(snap(i, concept, formation), 30);
    assert.equal(s.result.kind, "run");
    const at = s.blocks.filter((b) => b.t1 === s.t && s.byId[b.by].pos === "OL");
    const film = createRunFilm(s);
    held += at.length;
    kept += at.filter((b) => b.t1 === null).length;
    let n = 0;
    while (n++ < 900 && !film.step(DT));
    assert.ok(n < 900);
    for (const b of s.blocks) assert.ok(b.t1 !== null && b.t1 >= b.t0);
  }
  assert.ok(held > 50 && kept > held * 0.85, `${kept} of ${held} kept`);
});

test("a ball held long on an RPO still brings the rush home", () => {
  let sacks = 0;
  for (let i = 0; i < 6; i++) {
    const s = snap(i, "rpoSlants", "gunTrips");
    command(s, { type: "pull" });
    until(s, 6);
    if (s.tackle || (s.result && s.result.kind === "sack")) sacks++;
  }
  assert.ok(sacks >= 5, `${sacks} of 6`);
});

test("on a bubble screen the line sets short and meets the rush early", () => {
  const held = [];
  for (let i = 0; i < 6; i++) {
    const s = snap(i, "bubbleScreen", "gunTrips", i % 2 ? FP : {});
    assert.equal(s.screen.kind, "bubble");
    assert.ok(!s.rpoRun);
    const line = lineOf(s);
    const y0 = avg(line.map((p) => p.y));
    until(s, 0.8);
    held.push(open(s).length);
    assert.ok(avg(line.map((p) => p.y)) > y0 - 0.5, "a short set");
  }
  assert.ok(avg(held) > 3, `${avg(held)} linemen engaged at 0.8 s`);
});

test("on runs free linemen seldom linger beside a free defender", () => {
  let cases = 0;
  ["insideZone", "wideZone", "duo", "power", "counter", "insideZone", "duo", "wideZone"].forEach((runType, i) => {
    const s = snap(i, "zoneRun", i % 2 ? "gunDoubles" : "aceTwins", { runType, kill: "stick", motionRate: 0 });
    const near = new Map();
    const watch = () => {
      if (s.struggle || s.tackle || s.t < 0.5) return;
      const busy = new Set(s.blocks.filter((b) => b.t1 === null).flatMap((b) => [b.by, b.on]));
      for (const p of lineOf(s)) {
        if (busy.has(p.id) || !s.defense.some((d) => !busy.has(d.id) && apart(p, d) < 1.2)) continue;
        const c = (near.get(p.id) || 0) + 1;
        near.set(p.id, c);
        if (c === 30) cases++;
      }
    };
    until(s, 30, watch);
    const film = createRunFilm(s, { ...s.run, yards: 7 });
    for (let n = 0; n < 900 && !film.step(DT); n++) watch();
  });
  assert.ok(cases <= 4, `${cases} cases`);
});

test("dropbacks are left alone", () => {
  const s = until(snap(0, "slantFlat", "gunDoubles"), 1.5);
  assert.ok(!s.rpoRun && s.pocket);
  assert.ok(s.blocks.length && s.blocks.every((b) => b.kind === "pass" || b.kind === "double"));
  assert.ok(LINE.top <= 1);
});

test("the shovel's man crosses behind the line untouched", () => {
  for (let i = 0; i < 6; i++) {
    const s = snap(i, "shovel", "gunTrey", i % 2 ? FP : {});
    const man = s.byId[s.rpoRun.flip];
    const held = s.rushers.filter((d) => d.rush.blockerId);
    let near = 9;
    const watch = () => {
      if (s.t < 0.5 || (s.phase !== "live" && s.phase !== "air")) return;
      for (const p of [...lineOf(s), ...held]) near = Math.min(near, apart(p, man));
    };
    until(s, 0.8, watch);
    throwFirst(s);
    until(s, 2.5, watch);
    assert.ok(near > 0.5, `came within ${near.toFixed(2)}`);
  }
});

test("linemen on screens keep out of one another before the catch", () => {
  let close = 0;
  for (let i = 0; i < 8; i++) {
    const s = snap(i, "teScreen", "aceTwins", i % 2 ? FP : {});
    const line = lineOf(s);
    let near = 9;
    const watch = () => {
      if (s.phase !== "live" && s.phase !== "air") return;
      for (let a = 0; a < 5; a++) for (let b = a + 1; b < 5; b++) near = Math.min(near, apart(line[a], line[b]));
    };
    until(s, 1.3, watch);
    throwFirst(s);
    until(s, 3, watch);
    if (near < 0.4) close++;
  }
  assert.ok(close <= 1, `${close} of 8`);
});

test("after the catch held pairs make way for the shovel's man", () => {
  let through = 0, caught = 0;
  for (let i = 0; i < 12; i++) {
    const s = until(snap(i, "shovel", "gunTrey", { ...FP, runCredibility: 0.9 }), 0.8);
    throwFirst(s);
    let near = 9;
    until(s, 30, () => {
      if (s.phase !== "yac" || s.tackle || s.t - s.yacStart > 1) return;
      const c = s.byId[s.carrier];
      for (const b of open(s)) {
        const d = s.byId[b.on];
        near = Math.min(near, apart(c, s.byId[b.by]), apart(c, d));
        assert.ok(Math.abs(d.vx) < 3.2, `a pair slides at ${d.vx.toFixed(1)} yd/s`);
      }
    });
    if (s.catchKind === "complete") caught++;
    if (near < 0.4) through++;
  }
  assert.ok(caught >= 8 && through <= 1, `${through} of ${caught} ran through a pair`);
});
