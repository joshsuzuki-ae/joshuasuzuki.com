// RPOs, the shovel option and the zone read on the measured bodies and clock
// (qb/js/sim/rpo-run.js).
import test from "node:test";
import assert from "node:assert/strict";
import { DT, createSnap, command, step, autoThrowType } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { onNewClock } from "../qb/js/sim/play-clock.js";
import { createRunFilm } from "../qb/js/sim/run-film.js";
import { analyzeSnap } from "../qb/js/sim/oracle.js";
import { RPO } from "../qb/js/sim/rpo-run.js";

const COVERS = ["cover3", "cover1", "cover2", "cover4", "cover6", "cover1Dog"];
const PLAYS = [["rpoSlants", "gunTrips", "rpo"], ["rpoStick", "gunTrey", "rpo"], ["rpo", "gunDoubles", "rpo"], ["shovel", "gunTrey", "shovel"], ["zoneRead", "gunDoubles", "option"]];
const FP = { protectionCalls: true, scramble: true, fullCall: true, freeScramble: true, screenRules: true, playerEyes: false };
const speed = (p) => Math.hypot(p.vx, p.vy);
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const avg = (a) => a.reduce((x, y) => x + y, 0) / a.length;

function setup(i, concept, formation, extra = {}) {
  return { seed: 500 + i * 61, knobs: KNOBS, los: 35, ballX: FIELD_WIDTH / 2, dir: i % 2 ? -1 : 1, down: 1, togo: 10, formation, concept, kill: concept, coverage: COVERS[i % COVERS.length], auto: true, motion: null, runCredibility: 0.6, ...extra };
}
function snap(i, concept, formation, extra) {
  const s = createSnap(setup(i, concept, formation, extra));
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
function finish(s, each) {
  until(s, 30, each);
  assert.equal(s.phase, "dead");
  return s;
}
function throwTo(s, n = 0) {
  const r = s.byId[s.reads[n % s.reads.length].id];
  return command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) });
}
const keep = (s) => (s.drop.option ? command(s, { type: "keep" }) : throwTo(s));

test("these plays run on the measured clock and say what they are", () => {
  for (const key of ["rpo", "shovel", "zoneRead"]) assert.ok(onNewClock(key, {}), key);
  for (const [concept, formation, fam] of PLAYS) {
    const s = snap(0, concept, formation);
    assert.equal(s.physics, 2);
    assert.equal(s.rpoRun.fam, fam);
    assert.ok(s.clock);
    const m = s.mesh;
    assert.equal(m.kind, fam === "option" ? "option" : "rpo");
    assert.equal(m.rb, s.byRole.rb.id);
    assert.equal(m.given, null);
    assert.ok(m.t0 < m.t && m.t < m.t1 && m.t1 - m.t0 > 0.15 && m.t1 - m.t0 < 0.4, "the ride lasts about a quarter second");
    assert.ok(s.carryOut.t1 > s.carryOut.t0);
    assert.deepEqual(JSON.parse(JSON.stringify(s.rpoRun)), s.rpoRun, "plain data");
  }
  assert.ok(!snap(0, "slantFlat", "gunDoubles").rpoRun, "other plays are left alone");
});

test("the back hits the mesh moving, within arm's reach, and the quarterback carries out", () => {
  for (const [concept, formation] of [...PLAYS, ["rpoSlants", "aceTwins"]]) {
    for (let i = 0; i < 3; i++) {
      const s = snap(i, concept, formation);
      const rb = s.byRole.rb;
      let x = rb.x, y = rb.y, near = 9;
      finish(s, () => {
        assert.ok(Math.hypot(rb.x - x, rb.y - y) < 0.15, `${concept}: no jump on the way`);
        x = rb.x; y = rb.y;
        near = Math.min(near, apart(rb, s.qb));
      });
      assert.equal(s.result.kind, "run");
      assert.equal(s.mesh.given, true);
      assert.ok(s.handoffT >= 0.9 && s.handoffT <= 1.35, `${concept}: mesh at ${s.handoffT}`);
      const gap = apart(rb, s.qb);
      assert.ok(gap > 0.6 && gap < 1.05, `${concept} ${formation}: gap ${gap}`);
      assert.ok(near > 0.5, `${concept} ${formation}: came within ${near}`);
      assert.ok(speed(rb) > 2.6 && speed(rb) < 6.2, `${concept} ${formation}: ${speed(rb)} yd/s`);
      const depth = s.los - rb.y;
      assert.ok(depth > 3.8 && depth < 5.2, `${concept}: ${depth} deep`);
      const q = { x: s.qb.x, y: s.qb.y };
      const film = createRunFilm(s);
      const end = s.t + 1.2;
      for (let n = 0; n < 900 && !film.step(DT) && s.t < end; n++);
      assert.ok(apart(q, s.qb) > 0.4, `${concept} ${formation}: carried out ${apart(q, s.qb)}`);
    }
  }
});

test("a throw pressed before the mesh leaves after the ride, and the back sells the run", () => {
  for (const [concept, formation] of PLAYS.slice(0, 4)) {
    const s = snap(1, concept, formation);
    until(s, 0.6);
    assert.ok(throwTo(s));
    const at = s.drop.shovel || s.drop.ride;
    assert.ok(s.throwQueue && s.throwQueue.releaseT >= at - 1e-6);
    until(s, s.drop.mesh + 0.05);
    assert.equal(s.mesh.given, false);
    assert.equal(s.carryOut, null);
    const rb = s.byRole.rb;
    const from = { x: rb.x, y: rb.y };
    until(s, s.drop.mesh + 1);
    assert.ok(s.throwInfo.t >= at - 0.02 && s.throwInfo.t < 2.3, `${concept}: thrown at ${s.throwInfo.t}`);
    assert.ok(apart(from, rb) > 1, `${concept}: sold ${apart(from, rb)}`);
    finish(s);
  }
});

test("the controls at the mesh are the same", () => {
  for (const [concept, formation] of PLAYS) {
    const g = until(snap(2, concept, formation), 0.5);
    const spot = { x: g.mesh.x, y: g.mesh.y };
    assert.ok(command(g, { type: "give" }));
    // Asked for early, the give stands and is made at the mesh.
    assert.equal(g.phase, "live");
    assert.ok(!keep(g) && !command(g, { type: "pull" }) && !command(g, { type: "throwAway" }));
    finish(g);
    assert.equal(g.result.kind, "run");
    assert.equal(g.mesh.given, true);
    assert.ok(Math.abs(g.handoffT - g.drop.mesh) < 0.02 && apart(g.byRole.rb, g.qb) <= RPO.reach);
    const k = until(snap(2, concept, formation), 0.5);
    if (k.drop.option) {
      assert.ok(command(k, { type: "keep" }));
      assert.ok(k.optionKeep && k.qbRunner);
      assert.equal(k.mesh.given, false);
      assert.ok(k.mesh.early && k.mesh.x === spot.x && k.mesh.y === spot.y);
    } else {
      assert.ok(command(k, { type: "pull" }));
      until(k, k.drop.mesh + 0.5);
      assert.ok(k.qbPulled && k.ball.state === "held");
      assert.ok(throwTo(k));
      until(k, k.t + 0.8);
      assert.ok(k.throwInfo, "a later throw goes");
    }
    finish(k);
  }
  // No back: nothing to mesh with, and the play still runs.
  const e = snap(0, "rpoSlants", "gunEmpty");
  assert.equal(e.mesh, null);
  until(e, 0.7);
  throwTo(e);
  finish(e);
});

test("what the read defender does shows before the mesh", () => {
  const seen = { rpo: [[], []], option: [[], []] };
  for (let i = 0; i < 24; i++) {
    const s = snap(i, i % 2 ? "rpoSlants" : "rpoStick", "gunTrey", { coverage: "cover3" });
    const c = s.byId[s.conflictId];
    const y = c.y;
    until(s, s.drop.mesh - 0.3);
    seen.rpo[s.rpoBite ? 1 : 0].push(y - c.y);
    const z = snap(i, "zoneRead", "gunDoubles");
    const e = z.byId[z.conflictId];
    const x = e.x;
    until(z, z.drop.mesh - 0.4);
    seen.option[z.endCrash ? 1 : 0].push((x - e.x) * z.readSide);
  }
  for (const [fam, [sits, bites]] of Object.entries(seen)) {
    assert.ok(sits.length > 2 && bites.length > 2, `${fam}: both reads happen`);
    assert.ok(avg(bites) - avg(sits) > 0.5, `${fam}: ${avg(bites)} against ${avg(sits)}`);
  }
});

test("reading the end right pays on the zone read", () => {
  const yds = [[], []];
  for (let i = 0; i < 16; i++) {
    const s = until(snap(i, "zoneRead", i % 2 ? "gunTrips" : "gunDoubles"), 0.8);
    assert.ok(keep(s));
    finish(s);
    if (!s.scrapeId) yds[s.endCrash ? 1 : 0].push(s.result.yards || 0);
  }
  assert.ok(avg(yds[1]) > avg(yds[0]) + 1, `keep on a crash ${avg(yds[1])}, on a sit ${avg(yds[0])}`);
});

test("the answer key's moment is the press before the mesh", () => {
  const an = analyzeSnap(setup(3, "rpoSlants", "gunTrips", { coverage: "cover3" }), { variants: 2 });
  assert.ok(an && an.reads.length);
  const s = snap(3, "rpoSlants", "gunTrips", { coverage: "cover3" });
  for (const r of an.reads) assert.ok(Math.abs(r.idealT - (s.drop.mesh - RPO.press)) < 0.01);
  assert.ok(Math.abs(s.beats[0] - an.reads[0].idealT) < 0.01);
});

test("under the screen rules the bubble's man holds for the ride and a late throw is flagged", () => {
  let flags = 0;
  for (let i = 0; i < 6; i++) {
    const s = snap(i, "rpo", "gunTrips", FP);
    const R = s.screen && s.screen.rules;
    assert.ok(R, "the bubble has its rules");
    assert.ok(Math.abs(R.lastKey - (s.drop.mesh - RPO.press)) < 0.01);
    assert.ok(R.turnAt >= s.drop.mesh);
    const r = s.byId[R.id];
    command(s, { type: "pull" });
    until(s, s.drop.ride);
    assert.ok(r.y < s.los, "behind the line when the on-time ball leaves");
    until(s, 2.6);
    if (s.phase === "live") command(s, { type: "throw", id: r.id, throwType: "bullet" });
    finish(s);
    if (s.result.kind === "penalty") flags++;
  }
  assert.ok(flags >= 2, `${flags} of 6 late throws flagged`);
});

test("a back kept in to block can still be given the ball for a loss", () => {
  let n = 0;
  for (const [concept, formation] of PLAYS) for (const yards of [-4, -3]) {
    const s = createSnap(setup(n, concept, formation));
    assert.ok(command(s, { type: "maxProtect", on: true }));
    command(s, { type: "snap" });
    finish(s);
    if (!s.run) continue;
    n++;
    const film = createRunFilm(s, { ...s.run, yards });
    let i = 0;
    let fast = 0;
    for (; i < 400 && !film.step(DT); i++) for (const p of [...s.offense, ...s.defense]) fast = Math.max(fast, speed(p));
    assert.ok(i < 400 && fast < 15, `${concept} for ${yards}: ${fast} yd/s over ${i} steps`);
    assert.ok(Math.abs(s.byRole.rb.y - s.los - yards) <= 0.6, "ends on the spot");
  }
  assert.ok(n >= 6, `${n} gives`);
});

test("the back stays out of the line to the end being read, and out of a keep's way", () => {
  for (const [concept, formation] of [["shovel", "gunTrey"], ["zoneRead", "gunDoubles"], ["zoneRead", "gunTrips"]]) {
    for (let i = 0; i < 4; i++) {
      const s = snap(i, concept, formation);
      const c = s.byId[s.conflictId];
      const rb = s.byRole.rb;
      until(s, s.drop.mesh - 0.1, () => {
        const dx = c.x - s.qb.x, dy = c.y - s.qb.y, l = Math.hypot(dx, dy);
        const bx = rb.x - s.qb.x, by = rb.y - s.qb.y;
        const along = (bx * dx + by * dy) / l;
        assert.ok(along <= 0 || Math.abs(bx * dy - by * dx) / l > 0.3, `${concept}: the back hides the end at ${s.t}`);
      });
      const end = s.dropPath[s.dropPath.length - 1];
      assert.ok(apart(end, s.qb) < 0.05, "the planned drop ends where he stands");
    }
  }
  for (const before of [0.8, 0.4, 0.3, 0.2, 0.05]) {
    const s = snap(1, "zoneRead", "gunTrips");
    until(s, s.drop.mesh - before);
    assert.ok(keep(s));
    const from = { x: s.qb.x, y: s.qb.y };
    let near = 9;
    until(s, s.drop.mesh + 0.6, () => (near = Math.min(near, apart(s.byRole.rb, s.qb))));
    assert.ok(near > 0.6, `kept ${before} s early: came within ${near}`);
    assert.ok(apart(from, s.qb) > 0.8, "and he is away");
  }
});

test("a back kept in to block comes through the mesh to take the ball, and protects once it is kept", () => {
  for (const [concept, formation] of [...PLAYS, ["rpo", "ucDoubles"], ["zoneRead", "iPro"]]) {
    for (const [i, extra] of [[0, {}], [5, FP]]) {
      const make = () => {
        const s = createSnap(setup(i, concept, formation, extra));
        assert.ok(command(s, i ? { type: "protect", id: s.byRole.rb.id } : { type: "maxProtect" }));
        command(s, { type: "snap" });
        return s;
      };
      const s = make();
      const rb = s.byRole.rb;
      assert.equal(rb.status, "blocking");
      assert.equal(s.mesh && s.mesh.rb, rb.id, `${concept} ${formation}: he has a mesh`);
      finish(s);
      assert.equal(s.result.kind, "run");
      assert.ok(apart(rb, s.qb) < 1.05, `${concept} ${formation}: given ${apart(rb, s.qb)} yd away`);
      assert.ok(speed(rb) > 2.6 && s.mesh.given && s.carryOut);

      const k = until(make(), 0.6);
      assert.ok(k.drop.option ? keep(k) : command(k, { type: "pull" }));
      const b = k.byRole.rb;
      let at = { x: b.x, y: b.y };
      until(k, 2.5, () => {
        assert.ok(apart(at, b) < 0.16, `${concept} ${formation}: no jump`);
        at = { x: b.x, y: b.y };
      });
      assert.ok(k.qbPulled && !k.run);
      assert.equal(b.status, "blocking");
      finish(k);
    }
  }
  // With a man to block he goes to him after the mesh.
  let picked = 0;
  for (let i = 0; i < 12 && !picked; i++) {
    const s = createSnap(setup(i, "rpoSlants", "gunTrips", { ...FP, coverage: ["cover1Blitz", "fireZone", "cover0"][i % 3] }));
    command(s, { type: "maxProtect" });
    command(s, { type: "snap" });
    const rb = s.byRole.rb;
    if (!rb.block.rusherId) continue;
    command(s, { type: "pull" });
    until(s, 3, () => (picked += rb.block.engaged ? 1 : 0));
  }
  assert.ok(picked > 0, "he picks up his man");
});

test("the ball changes hands only within reach", () => {
  for (const [concept, formation] of [["rpoStick", "gunTrey"], ["zoneRead", "gunTrips"], ["shovel", "gunTrey"]]) {
    // Sent out on a route, he is nowhere near: the quarterback keeps it.
    const s = createSnap(setup(1, concept, formation));
    command(s, { type: "hotRoute", id: s.byRole.rb.id, route: "flat" });
    command(s, { type: "snap" });
    assert.equal(s.mesh, null);
    until(s, s.drop.mesh + 0.1);
    assert.ok(!s.run && s.qbPulled && s.ball.state === "held", concept);
    assert.equal(!!s.optionKeep, !!s.drop.option);
    finish(s);
    // Asked for early, the same: and once kept the ball is his to play.
    const a = createSnap(setup(1, concept, formation));
    command(a, { type: "hotRoute", id: a.byRole.rb.id, route: "flat" });
    command(a, { type: "snap" });
    until(a, 0.4);
    assert.ok(command(a, { type: "give" }));
    until(a, a.drop.mesh + 0.1);
    assert.ok(!a.run && a.qbPulled && command(a, { type: "move", x: 1, y: 0 }), concept);
    finish(a);

    // Held up on the way, he is waited for.
    const w = snap(1, concept, formation);
    until(w, w.drop.mesh - 0.1);
    const rb = w.byRole.rb;
    rb.x = w.qb.x - w.mesh.side * 1.6;
    rb.y = w.qb.y - 0.4;
    finish(w);
    assert.equal(w.result.kind, "run");
    assert.ok(w.handoffT > w.drop.mesh + 0.05 && apart(rb, w.qb) <= RPO.reach, `${concept}: ${w.handoffT}`);
    assert.equal(w.mesh.t, w.handoffT);
  }
});

test("his eyes go to an early throw once the mesh is over", () => {
  const make = () => snap(0, "rpo", "ucDoubles", { seed: 11 });
  const s = make();
  const same = until(make(), 0.3);
  const was = s.qbEyes.id;
  const far = s.reads.map((r) => s.byId[r.id]).sort((a, b) => Math.abs(b.x - s.byId[was].x) - Math.abs(a.x - s.byId[was].x))[0];
  until(s, 0.3);
  assert.ok(command(s, { type: "throw", id: far.id, throwType: "bullet" }));
  command(same, { type: "throw", id: was, throwType: "bullet" });
  const due = s.throwQueue.releaseT;
  until(s, s.drop.mesh - 0.05, () => {
    step(same);
    assert.equal(s.qbEyes.id, was);
    assert.ok(Math.abs(Math.sin(s.qb.facing - same.qb.facing)) < 0.05, "his body rides on");
  });
  until(s, s.drop.mesh + 0.05);
  assert.equal(s.qbEyes.id, far.id);
  finish(s);
  assert.ok(s.throwInfo.eyesOn && s.throwInfo.t < due + 0.1, `thrown at ${s.throwInfo.t}`);
});

test("a keep builds speed out of the mesh", () => {
  for (const before of [0.6, 0.4, 0.1, 0.02]) {
    for (const extra of [{}, FP]) {
      // Among solid bodies he feels a tackle he breaks, so the smooth
      // build-up is measured up to that one, as up to a tackle made, and
      // another snap is tried until one runs the whole way.
      let whole = false;
      for (let i = 3; i < 9 && !whole; i++) {
        const s = snap(i, "zoneRead", "gunDoubles", extra);
        until(s, s.drop.mesh - before);
        const q = s.qb;
        let vx = q.vx, vy = q.vy, jolt = 0, four = null;
        assert.ok(keep(s));
        const t0 = s.t;
        let broke = false;
        until(s, t0 + 1.2, () => {
          if (s.tackle) return;
          if (s.solid && !broke) broke = s.events.some((e) => e.kind === "miss" && e.t >= t0);
          if (!broke) jolt = Math.max(jolt, Math.hypot(q.vx - vx, q.vy - vy));
          vx = q.vx;
          vy = q.vy;
          if (four === null && speed(q) >= 4) four = s.t - t0;
        });
        whole = !broke;
        assert.ok(jolt < 0.5, `kept ${before} s early: ${jolt} yd/s in one step`);
        assert.ok(four === null ? !!s.tackle || broke : four > 0.4 && four < 0.9, `kept ${before} s early: 4 yd/s after ${four} s`);
      }
      assert.ok(whole, `kept ${before} s early: a broken tackle on every snap tried`);
    }
  }
});

test("on a keep the line blocks the run, and nobody runs through anybody", () => {
  let crashes = 0;
  for (let i = 0; i < 12; i++) {
    const s = snap(i, "zoneRead", i % 2 ? "gunTrips" : "gunDoubles", i % 3 ? {} : FP);
    const line = s.blockers.filter((b) => b.pos === "OL");
    const from = avg(line.map((b) => b.y));
    until(s, s.drop.mesh - 0.15);
    assert.ok(avg(line.map((b) => b.y)) > from, "the line goes forward");
    assert.ok(keep(s));
    const e = s.byId[s.conflictId];
    let qb = 9, end = 9;
    finish(s, () => {
      if (s.tackle) return;
      for (const b of line) qb = Math.min(qb, apart(b, s.qb));
      end = Math.min(end, apart(e, s.byRole.rb));
    });
    assert.ok(qb > 0.5, `the keeper came within ${qb} of a lineman`);
    if (!s.endCrash) continue;
    crashes++;
    assert.ok(end > 0.5, `the crashing end came within ${end} of the back`);
  }
  assert.ok(crashes > 2);
});

test("the box comes for a quarterback who runs the shovel himself", () => {
  const yds = [];
  for (let i = 0; i < 12; i++) {
    const s = until(snap(i, "shovel", "gunTrey", { ...FP, runCredibility: 0.9 }), 0.4);
    command(s, { type: "move", x: -s.rpoRun.flipSide * 0.5, y: 0.86, manual: true });
    finish(s);
    assert.ok(s.rpoRun.ran > s.drop.mesh, "the box read the run");
    yds.push(s.result.yards || 0);
  }
  assert.ok(avg(yds) < 4.5, `ran for ${avg(yds)}`);
  // A step across to flip it is no run.
  const s = until(snap(1, "shovel", "gunTrey", FP), 0.4);
  command(s, { type: "move", x: 1, y: 0, manual: true });
  until(s, s.drop.mesh + 0.1);
  throwTo(s);
  finish(s);
  assert.equal(s.rpoRun.ran, undefined);
});
