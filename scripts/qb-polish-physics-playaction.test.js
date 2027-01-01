// Play action on the measured clock (qb/js/sim/play-action.js): the drop,
// the boot, the back's fake, the linebackers' bite and the time shot plays get.
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, predictRoute, autoThrowType } from "../qb/js/sim/engine.js";
import { PA, fitFake, sellsFake } from "../qb/js/sim/play-action.js";
import { timedDrop } from "../qb/js/sim/play-clock.js";
import { CONCEPTS, DROPS } from "../qb/js/sim/offense.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";

const knobs = { ...KNOBS, rushTime: 50 };
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const speed = (p) => Math.hypot(p.vx, p.vy);
const within = (v, lo, hi, what) => assert.ok(v >= lo && v <= hi, `${what}: ${v.toFixed(2)} outside ${lo}..${hi}`);

function snap(concept, formation, o = {}) {
  const s = createSnap({ seed: 7, knobs, los: 35, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation, concept, kill: concept, coverage: "cover3", auto: true, ...o });
  command(s, { type: "snap" });
  assert.equal(s.physics, 2);
  return s;
}
function until(s, t, each) {
  while (s.phase === "live" && s.t < t - 1e-9) {
    step(s);
    if (each) each();
  }
}
const CALLS = [["yankee", "iPro"], ["burnerPost", "aceTwins"], ["drift", "iPro"], ["longDig", "aceTwins"], ["overWheel", "aceTwins"], ["paShot", "gunDoubles"], ["burnerPost", "gunTrips"], ["overWheel", "gunDoubles"], ["paBoot", "iPro"], ["paBoot", "gunDoubles"]];

test("a play-action drop keeps to the measured depth, time and speed", () => {
  for (const [formation, depth, peak] of [["iPro", [7.8, 9.5], [4.0, 4.9]], ["gunDoubles", [6.5, 8.2], [1.4, 2.8]]]) {
    const s = snap("yankee", formation);
    const y0 = s.qb.y;
    const ys = [];
    let top = 0;
    until(s, s.drop.setTime + 0.05, () => {
      ys.push(s.qb.y);
      top = Math.max(top, speed(s.qb));
    });
    const most = Math.min(...ys);
    within(s.los - most, depth[0], depth[1], `${formation} depth`);
    within(top, peak[0], peak[1], `${formation} peak`);
    within((ys.findIndex((y) => y0 - y >= 0.9 * (y0 - most)) + 1) / 60, 1.7, 2.45, `${formation} t90`);
    // From the gun he waits on the back.
    if (formation === "gunDoubles") within(y0 - ys[Math.round((s.drop.fake - 0.2) * 60)], 0, 0.5, "creep");
  }
});

test("a boot gains its depth before its width and rolls on", () => {
  for (const dir of [1, -1]) {
    const s = snap("paBoot", "iPro", { dir });
    const wide = () => (s.qb.x - s.ballX) * s.bootSide;
    until(s, 2.0);
    within(wide(), -1.8, 0.4, "wide at 2 s");
    within(s.los - s.qb.y, 6.8, 8.5, "deep at 2 s");
    until(s, 3.0);
    within(wide(), 2.5, 5.5, "wide at 3 s");
    within(s.los - s.qb.y, 8.8, 10.8, "deep at 3 s");
    within(speed(s.qb), 4.5, 6.5, "speed at 3 s");
    assert.ok(!s.scramble);
    const end = s.dropPath[s.dropPath.length - 1];
    within(end.t, s.drop.setTime + 1.7, s.drop.setTime + 1.9, "path end");
    const id = s.reads[s.reads.length - 1].id;
    assert.ok(command(s, { type: "throw", id, throwType: autoThrowType(s, s.byId[id]) }));
    until(s, 3.8);
    assert.ok(s.throwInfo, "throws off the roll");
  }
});

test("the back sells the fake through the mesh without jumps", () => {
  for (const [concept, formation] of CALLS) {
    for (const dir of [1, -1]) {
      const s = snap(concept, formation, { dir, seed: dir > 0 ? 3 : 11 });
      const what = `${concept} ${formation} ${dir}`;
      const F = s.playAction;
      const rb = s.byRole.rb;
      assert.equal(F.rb, rb.id, what);
      assert.equal(s.mesh.kind, "fake");
      assert.equal(s.mesh.t, F.t);
      assert.ok(s.mesh.t0 < s.mesh.t && s.mesh.t < s.mesh.t1);
      within(gap(s.mesh, F.qb), 0.8, 1.1, `${what} planned gap`);
      let near = 99;
      let at = 0;
      let v = 0;
      let was = { x: rb.x, y: rb.y, vx: rb.vx, vy: rb.vy };
      let jump = 0;
      until(s, F.out + 0.3, () => {
        const g = gap(rb, s.qb);
        if (g < near) [near, at, v] = [g, s.t, speed(rb)];
        jump = Math.max(jump, Math.hypot(rb.vx - was.vx, rb.vy - was.vy));
        assert.ok(gap(rb, was) < 0.2, `${what} teleported`);
        was = { x: rb.x, y: rb.y, vx: rb.vx, vy: rb.vy };
      });
      within(near, 0.75, 1.15, `${what} gap`);
      within(at - F.t, -0.2, 0.2, `${what} mesh time`);
      within(v, 2, 8, `${what} speed`);
      within(jump, 0, 1, `${what} change of speed in a tick`);
      assert.ok(!sellsFake(s, rb));
      if (s.drop.boot) assert.equal(F.side, -s.bootSide, what);
    }
  }
});

test("after the fake the back goes on to his route or his block", () => {
  const s = snap("overWheel", "aceTwins");
  const rb = s.byRole.rb;
  assert.equal(s.playAction.then, "route");
  for (const b of rb.breaks) assert.ok(b.t > s.playAction.out, "breaks come after the fake");
  until(s, 0.5);
  const ahead = predictRoute(rb, 1.5, s);
  until(s, 2.0);
  within(gap(rb, ahead), 0, 1.5, "foreseen through the fake");
  until(s, 3.3);
  assert.ok(rb.y - s.los > 3 && rb.vy > 3, `wheel ${(rb.y - s.los).toFixed(1)} yd deep at 3.3 s`);

  const b = snap("yankee", "iPro", { coverage: "cover1Blitz", knobs: KNOBS });
  assert.equal(b.playAction.then, "block");
  until(b, b.playAction.out + 0.1);
  assert.equal(b.byRole.rb.status, "blocking");
  assert.ok(!sellsFake(b, b.byRole.rb));
});

test("routes make room for the back coming out of the fake", () => {
  for (const [concept, formation, seed] of [["overWheel", "gunBunch", 20], ["paCrossers", "tight13", 22]]) {
    const s = snap(concept, formation, { seed, ballX: 26.67, protection: "check" });
    const rb = s.byRole.rb;
    const F = s.playAction;
    assert.equal(F.then, "route");
    assert.ok(rb.y < s.los - 3 && rb.vx === 0 && rb.vy === 0, "he starts where he lined up");
    assert.equal(rb.route.run.pre, undefined);
    assert.equal(rb.startAt, F.go);
    for (const b of rb.breaks) assert.ok(b.t > F.out, `${concept}: breaks come after the fake`);
    let near = 99;
    for (const r of s.receivers) {
      if (r === rb || !r.route.run) continue;
      for (let t = 0.6; t < 4; t += 0.1) near = Math.min(near, gap(predictRoute(rb, t, s), predictRoute(r, t, s)));
    }
    within(near, 1, 99, `${concept} ${formation} room`);
  }
});

test("about half the linebackers bite, deepest near 2.1 s", () => {
  let n = 0;
  let bit = 0;
  let when = 0;
  let deep = 0;
  for (let seed = 1; seed <= 24; seed++) {
    const s = snap("burnerPost", "aceTwins", { seed, runCredibility: 0.6, coverage: seed % 2 ? "cover3" : "cover2" });
    const lbs = s.defense.filter((d) => d.ai.bite && d.y - s.los >= 2.5 && d.y - s.los <= 8 && Math.abs(d.x - s.ballX) <= 7).map((d) => ({ d, y0: d.y, most: 0, t: 0 }));
    until(s, 2.5, () => {
      for (const l of lbs) if (l.y0 - l.d.y > l.most) [l.most, l.t] = [l.y0 - l.d.y, s.t];
    });
    for (const l of lbs) {
      const b = l.d.ai.bite;
      assert.ok(b.t0 < b.peak && b.peak <= b.t1);
      n++;
      if (l.most >= 1) {
        bit++;
        when += l.t;
        deep += l.most;
      }
    }
  }
  assert.ok(n >= 30, `${n} linebackers`);
  within(bit / n, 0.3, 0.8, "share biting");
  within(when / bit, 1.7, 2.45, "time of the bite");
  within(deep / bit, 1.8, 3.2, "depth of the bite");
});

test("a more believable run draws more bites", () => {
  const count = (runCredibility) => {
    let n = 0;
    for (let seed = 1; seed <= 30; seed++) n += snap("yankee", "iPro", { seed, runCredibility }).defense.filter((d) => d.ai.bite && d.ai.bite.on).length;
    return n;
  };
  assert.ok(count(0.95) > count(0.3));
});

test("shot plays and the wheel get time for the verticals", () => {
  for (const qb of ["center", "gun"]) {
    const plain = timedDrop("paShot", DROPS.paShot, qb);
    const last = (d) => d.setTime + d.hitches * d.beat;
    for (const key of ["yankee", "burnerPost", "paShot", "overWheel"]) {
      const d = timedDrop("paShot", DROPS.paShot, qb, CONCEPTS[key]);
      assert.ok(d.setTime > plain.setTime && last(d) > last(plain), key);
      within(last(d), 3.3, 3.7, `${key} ${qb} last beat`);
    }
    const long = timedDrop("paLong", DROPS.paLong, qb, CONCEPTS.longDig);
    assert.ok(last(long) > last(timedDrop("paLong", DROPS.paLong, qb)));
    assert.equal(timedDrop("paQuick", DROPS.paQuick, qb, CONCEPTS.drift).fit, undefined);
  }
  assert.equal(fitFake("paQuick", { ...DROPS.paQuick }, { routes: { f1: "dig" } }, "center").fit, "dig");
  assert.equal(fitFake("paShot", { ...DROPS.paShot }, CONCEPTS.overWheel, "center").fit, "shot");
  assert.equal(fitFake("paLong", { ...DROPS.paLong }, CONCEPTS.fleaFlicker, "center").fit, undefined);
  const s = snap("burnerPost", "aceTwins");
  assert.ok(s.lastBeat >= 3.3 && s.beats.length === 1 + PA.fit.paShot.shot.hitches);
});

test("the same snap plays the same, and a straight drop has no fake", () => {
  const run = () => {
    const s = snap("overWheel", "aceTwins", { knobs: KNOBS });
    until(s, 3);
    return [...s.offense, ...s.defense].map((p) => [p.x, p.y]);
  };
  assert.deepEqual(run(), run());
  const s = snap("dagger", "gunDoubles");
  assert.ok(!s.playAction);
  assert.ok(s.defense.every((d) => !d.ai.bite));
});
