// Drops, rhythm beats, pocket steps and the windup on the measured clock
// (qb/js/sim/play-clock.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, step, command, earliestRelease } from "../qb/js/sim/engine.js";
import { freshSnap } from "../qb/js/sim/oracle.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { alignFormation } from "../qb/js/sim/offense.js";
import { WINDUP, TIMED, RHYTHM, FEET, SPLIT, countSteps, dropAt, dropStep, pocketStep, driftShare, fitDrop, refitDrop } from "../qb/js/sim/play-clock.js";

const setup = (o = {}) => ({ seed: 11, knobs: KNOBS, los: 35, ballX: 26.6, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "drive", kill: o.concept || "drive", coverage: "cover3", auto: true, motion: null, ...o });
const snap = (o) => freshSnap(setup(o));
const until = (s, t) => {
  while (s.phase === "live" && !s.tackle && s.t < t) step(s);
  return s;
};
const CALLS = { gun1: ["lion", "gunDoubles"], gun3: ["stick", "gunTrips"], gun5: ["drive", "gunDoubles"], uc3: ["lion", "ucDoubles"], uc5: ["drive", "ucDoubles"], uc7: ["dagger", "ucDoubles"] };

test("each straight drop has the steps, depth and pace of its kind", () => {
  for (const [key, [concept, formation]] of Object.entries(CALLS)) {
    const depths = new Set();
    for (let seed = 1; seed <= 6; seed++) {
      const s = snap({ seed, concept, formation });
      assert.equal(s.dropKey, key);
      assert.equal(s.clock.steps, TIMED[key].steps, key);
      if (key.startsWith("gun") && s.clock.steps < 5) assert.equal(s.clock.style, "shuffle");
      const end = s.dropPath[s.dropPath.length - 1];
      assert.equal(end.t, s.clock.dropEnd);
      assert.ok(Math.abs(end.y - s.dropTarget.y) < 1e-9);
      let peak = 0;
      for (let t = s.clock.dropStart; t < s.clock.dropEnd; t += 0.05) peak = Math.max(peak, (dropAt(s, t).y - dropAt(s, t + 0.05).y) / 0.05);
      assert.ok(peak < (key.startsWith("uc") ? 4.4 : 3.1), `${key} peaks at ${peak}`);
      depths.add(s.drop.setDepth.toFixed(3));
    }
    assert.ok(depths.size > 3, `${key} varies`);
  }
});

test("a longer path than its count fills reports more steps", () => {
  assert.equal(countSteps(3, "gun", 1.55, 1.36), 3);
  assert.equal(countSteps(3, "gun", 3.2, 1.85), 5);
  assert.equal(countSteps(5, "center", 5.45, 1.96), 5);
  assert.equal(countSteps(1, "gun", 1.1, 1.1), 1);
});

test("the drop holds its pace through uneven steps", () => {
  const s = snap();
  const t0 = (s.clock.dropStart + s.clock.dropEnd) / 2 - 0.2;
  const p = dropAt(s, t0);
  let t = t0;
  for (const dt of [1 / 60, 1 / 20, 1 / 240, 1 / 30, 1 / 120, 1 / 60]) {
    const was = p.y;
    t += dt;
    dropStep(s, p, t, dt);
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    assert.ok(Math.abs(p.y - dropAt(s, t).y) < 1e-9);
    assert.ok(Math.abs((p.y - was) / dt - (dropAt(s, t).y - dropAt(s, t - dt).y) / dt) < 1e-6);
  }
  until(s, t0);
  assert.ok(Math.abs(s.qb.y - dropAt(s, s.t).y) < 1e-6);
});

test("concepts with late breaks take a longer drop", () => {
  assert.equal(snap({ concept: "smash" }).dropKey, "gun5");
  assert.equal(refitDrop("stick", "gun3"), "gun3");
  assert.equal(fitDrop("gun3", { family: "dropback", routes: { f1: "comeback" }, reads: ["f1"] }), "gun5");
  assert.equal(fitDrop("gun3", { family: "dropback", routes: { f1: "quickOut" }, reads: ["f1"] }), "gun3");
  assert.equal(fitDrop("gun3", { drop: "gun3", routes: { f1: "dig" } }), "gun3");
});

test("deep drops keep three hitches and stretch for a late in-breaker", () => {
  const verts = snap({ concept: "verts" });
  const dagger = snap({ concept: "dagger" });
  assert.equal(verts.beats.length, 4);
  // The same call with nothing held out for.
  const late = RHYTHM.late;
  RHYTHM.late = {};
  const plain = snap({ concept: "dagger" });
  RHYTHM.late = late;
  assert.equal(snap({ concept: "dagger", formation: "ucDoubles" }).beats.length, 4);
  assert.equal(dagger.beats[0], dagger.drop.setTime);
  assert.equal(dagger.lastBeat, dagger.beats[3]);
  assert.ok(dagger.lastBeat >= plain.lastBeat);
  assert.ok(dagger.lastBeat - dagger.beats[0] <= 3 * RHYTHM.stretch + RHYTHM.lean + 1e-9);
  for (let i = 1; i < 4; i++) {
    const gap = dagger.beats[i] - dagger.beats[i - 1];
    assert.ok(gap >= RHYTHM.least - 1e-9 && gap <= RHYTHM.widest + 1e-9);
  }
  assert.ok(Math.abs(dagger.drop.beat * 3 - (dagger.lastBeat - dagger.beats[0])) < 1e-9);
});

test("the beats give nothing of the coverage away", () => {
  for (const concept of ["zIn", "texas", "stick"]) {
    const a = snap({ concept, formation: "gunTrips", coverage: "cover1" });
    const b = snap({ concept, formation: "gunTrips", coverage: "cover3" });
    assert.deepEqual(a.beats, b.beats, concept);
  }
});

test("he works the pocket after the top with his platform set", () => {
  const kinds = new Set();
  for (let seed = 1; seed <= 8; seed++) {
    const s = snap({ seed, concept: "zIn" });
    until(s, s.drop.setTime + 0.05);
    const y0 = s.qb.y;
    while (s.phase === "live" && !s.tackle && s.t < s.drop.setTime + 1.5) {
      step(s);
      if (!s.tackle) assert.equal(s.platform, "set");
      if (s.hitch) {
        assert.ok(!s.hitches.includes(s.hitch), "no shared record");
        assert.ok(Math.hypot(s.qb.vx, Math.max(0, s.qb.vy)) * driftShare(s) <= 1.2);
      }
    }
    if (s.phase === "live" && !s.tackle) assert.ok(s.hitches.length >= 2);
    assert.ok(s.qb.y >= y0 - 1e-6 && s.qb.y - y0 <= FEET.most + 0.1);
    for (const h of s.hitches) {
      kinds.add(h.kind);
      const len = Math.hypot(h.dx, h.dy);
      if (h.kind === "hitch") assert.ok(len <= 0.55 && Math.abs(h.t1 - h.t0 - 0.45) < 1e-9);
      if (h.kind === "climb") assert.ok(len >= 0.6 && h.t1 - h.t0 >= 0.55);
    }
  }
  assert.ok(kinds.has("hitch"), [...kinds].join());
  // An edge rusher level with him and room ahead: he climbs.
  const s = snap({ concept: "zIn" });
  until(s, s.drop.setTime + 0.05);
  s.rushers.forEach((r, i) => Object.assign(r, { x: s.qb.x + 4, y: s.qb.y + (i ? 8 : 0.5), rush: { ...r.rush, edge: true, phase: "engaged" } }));
  Object.assign(s, { t: s.drop.setTime + 0.6, hitch: null, feet: null });
  s.qb.vx = s.qb.vy = 0;
  assert.ok(pocketStep(s, s.qb, 1 / 60));
  assert.equal(s.hitch.kind, "climb");
  assert.ok(s.hitch.dy > 0.8 && s.hitch.dx < 0);
});

test("press, planned release, windup and beat agree", () => {
  for (const [at, n] of [[0.2, 0], [2.3, 0], [2.5, 2], [2.9, 3]]) {
    const s = until(snap(), at);
    const id = s.reads[n].id;
    const t0 = s.t;
    assert.ok(command(s, { type: "throw", id, throwType: "bullet" }));
    let planned = s.throwQueue.releaseT;
    assert.ok(planned >= Math.max(earliestRelease(s), t0 + WINDUP) - 1e-6);
    while (s.throwQueue && s.phase === "live") {
      planned = s.throwQueue.releaseT;
      step(s);
    }
    const ti = s.throwInfo;
    assert.equal(ti.commandT, t0);
    assert.ok(ti.t - t0 >= WINDUP - 1e-6);
    assert.ok(Math.abs(ti.t - planned) < 0.02, `${ti.t} vs ${planned}`);
    assert.ok(Math.abs(ti.t - ti.windT - WINDUP) < 1e-6);
    const near = s.beats.reduce((m, b) => (Math.abs(t0 - b) < Math.abs(m) ? t0 - b : m), Infinity);
    assert.ok(Math.abs(ti.beatDelta - near) < 1e-9);
    if (ti.t >= s.clock.setAt) assert.equal(ti.platform, "set");
  }
  const s = until(snap(), 2.5);
  assert.ok(command(s, { type: "throwAway" }));
  assert.equal(s.throwInfo.commandT, s.throwInfo.t);
});

test("receiver splits vary a little and the line stays put", () => {
  const base = alignFormation("gunDoubles", 1, 26.6, 35);
  let moved = 0;
  for (let seed = 1; seed <= 5; seed++) {
    const s = createSnap(setup({ seed }));
    for (const a of base) {
      const d = Math.abs(s.byId[`o_${a.label}`].home.x - a.x);
      if (a.pos === "WR") {
        assert.ok(d <= SPLIT.wide + 1e-9);
        if (d > 0.01) moved++;
      } else assert.equal(d, 0);
    }
  }
  assert.ok(moved > 5);
});

test("steering out of a pocket step pushes off as from a standstill", () => {
  for (const free of [false, true]) {
    const go = (mid) => {
      const s = snap({ concept: "zIn", scramble: true, freeScramble: free });
      for (const d of s.defense) d.down = 99;
      s.rushers = [];
      until(s, s.drop.setTime + 0.05);
      s.hitch = { t0: s.t - 0.2, t1: s.t + 0.4, dx: 0, dy: 1, kind: "climb" };
      s.qb.vx = 0;
      s.qb.vy = mid ? 2.2 : 0;
      if (!mid) s.hitch = null;
      const x0 = s.qb.x;
      command(s, { type: "move", x: 1, y: 0, manual: true });
      until(s, s.t + 0.3);
      assert.equal(s.hitch, null);
      return s.qb.x - x0;
    };
    const still = go(false);
    assert.ok(still > 0.1);
    assert.ok(go(true) > still * 0.9, `free ${free}`);
  }
});
