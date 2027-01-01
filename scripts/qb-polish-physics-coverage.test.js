// Coverage on the measured model: technique off the line, man and deep
// coverage, the post safety's jump and breaking on the ball
// (qb/js/sim/cover-move.js, coverage.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, autoThrowType, DT } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { angleDiff } from "../qb/js/sim/geom.js";
import { COVER, ballSteer, shortReact } from "../qb/js/sim/cover-move.js";

const FORMATION = { verts: "gunDoubles", smash: "gunDoubles", dagger: "gunDoubles", mesh: "gunDoubles", yankee: "iPro", burnerPost: "aceTwins", stick: "gunTrips", spacing: "gunEmpty", drive: "gunDoubles", slantFlat: "gunTrips" };

// A snap with the rush taken away, so the ball can be held.
function snap(concept, coverage, seed, more = {}) {
  const s = createSnap({ seed, knobs: KNOBS, los: 30, ballX: FIELD_WIDTH / 2, dir: seed % 2 ? -1 : 1, down: 1, togo: 10, formation: FORMATION[concept], concept, kill: concept, coverage, auto: true, ...more });
  command(s, { type: "snap" });
  for (const d of s.defense) if (d.rush) d.down = 99;
  s.rushers = [];
  return s;
}
function until(s, t, each) {
  for (let i = 0; i < 1200 && s.phase === "live" && s.t < t; i++) {
    step(s);
    if (each) each(s);
  }
  return s;
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const speed = (p) => Math.hypot(p.vx, p.vy);
const median = (xs) => xs.slice().sort((a, b) => a - b)[xs.length >> 1];
const manOf = (s, d) => (d.ai.assign.t === "man" ? s.byId[d.ai.assign.targetId] : null);
const seeds = (n, from = 1) => Array.from({ length: n }, (_, i) => from + i);

// Corners against verticals, by the technique they play. Catch is mostly a
// slot corner's.
const reps = { press: [], off: [], catch: [], bail: [], zone: [] };
for (const coverage of ["cover0", "cover1", "cover3", "simPressure"]) {
  for (const seed of seeds(8)) {
    const s = snap("verts", coverage, seed);
    const men = s.defense.filter((d) => d.cover && (d.role === "LCB" || d.role === "RCB" || (d.pos === "CB" && d.cover.tech === "catch"))).map((d) => ({ d, r: manOf(s, d), y0: d.y, pedal: 0, pedalT: 0, side: 0, at: null }));
    until(s, 3, () => {
      for (const m of men) {
        const v = speed(m.d);
        if (m.d.legs.gait === "pedal" && !m.d.legs.open) {
          m.pedal = Math.max(m.pedal, v);
          m.pedalT += DT;
        }
        if (m.d.legs.bail) m.side = Math.max(m.side, v);
        if (!m.at && m.d.cover.openT !== null) m.at = { t: m.d.cover.openT, gave: m.d.y - m.y0, cushion: m.r ? m.d.y - m.r.y : NaN };
      }
    });
    for (const m of men) if (m.at) reps[m.d.cover.tech].push({ ...m.at, pedal: m.pedal, pedalT: m.pedalT, side: m.side, depth: m.y0 - s.los });
  }
}
const mid = (tech, k) => median(reps[tech].map((m) => m[k]));

test("every technique is played", () => {
  for (const [tech, list] of Object.entries(reps)) assert.ok(list.length >= 3, `${tech}: ${list.length} corners`);
});

test("a press corner stays square about a second and gives little ground", () => {
  assert.ok(mid("press", "t") > 0.75 && mid("press", "t") < 1.35, `opens at ${mid("press", "t")}`);
  assert.ok(mid("press", "gave") < 1.8, `gives ${mid("press", "gave")} yd`);
});

test("an off corner pedals slowly and opens near 1.65 s with about 4 yd left", () => {
  assert.ok(mid("off", "t") > 1.3 && mid("off", "t") < 2.05, `opens at ${mid("off", "t")}`);
  assert.ok(mid("off", "cushion") > 2.8 && mid("off", "cushion") < 5.5, `cushion ${mid("off", "cushion")}`);
  assert.ok(mid("off", "pedal") > 1.5 && mid("off", "pedal") < 4.3, `pedal ${mid("off", "pedal")} yd/s`);
});

test("a catch corner waits for the receiver to get closer than an off corner does", () => {
  assert.ok(mid("catch", "cushion") < mid("off", "cushion") - 0.5, `catch ${mid("catch", "cushion")}, off ${mid("off", "cushion")}`);
});

test("a bail corner opens at once and runs side-on; a zone corner holds his pedal", () => {
  const tight = reps.bail.filter((m) => m.depth < COVER.bailDepth);
  assert.ok(tight.length > 0);
  assert.ok(median(tight.map((m) => m.t)) < 0.2, "opens at the snap");
  assert.ok(median(tight.map((m) => m.side)) > 4, "runs side-on");
  assert.ok(mid("zone", "t") > 1.1, `zone corner opens at ${mid("zone", "t")}`);
  assert.ok(mid("zone", "pedalT") > 0.6, `pedals ${mid("zone", "pedalT")} s`);
});

test("gaits are logged in order, without flicker, as plain data", () => {
  for (const [concept, coverage] of [["smash", "cover3"], ["mesh", "cover1"], ["dagger", "cover4"]]) {
    const s = until(snap(concept, coverage, 7), 3.5);
    for (const d of s.defense) {
      if (!d.cover) continue;
      assert.deepEqual(JSON.parse(JSON.stringify(d.cover)), d.cover);
      assert.deepEqual(JSON.parse(JSON.stringify(d.legs)), d.legs);
      const g = d.cover.gaits;
      for (let i = 0; i < g.length; i++) {
        assert.ok(["run", "pedal", "shuffle", "still"].includes(g[i].gait));
        if (i) {
          assert.notEqual(g[i].gait, g[i - 1].gait);
          assert.ok(g[i].t - g[i - 1].t >= COVER.dwell - 1e-9, `${d.role} flickers at ${g[i].t}`);
        }
      }
    }
  }
});

test("man defenders stay with their receivers without sharing their spot", () => {
  const gaps = [];
  let ticks = 0;
  let over = 0;
  for (const concept of ["verts", "smash", "dagger", "mesh"]) {
    for (const seed of seeds(3)) {
      const s = snap(concept, seed === 2 ? "twoMan" : "cover1", seed);
      const men = s.defense.filter((d) => d.legs && d.legs.own);
      until(s, s.beats[1] ?? s.beats[0], () => {
        if (s.t < 1.5) return;
        for (const d of men) {
          ticks++;
          if (dist(d, manOf(s, d)) < 0.5) over++;
        }
      });
      for (const d of men) gaps.push(dist(d, manOf(s, d)));
    }
  }
  assert.ok(gaps.length > 20);
  assert.ok(median(gaps) > 0.9 && median(gaps) < 3.5, `median separation ${median(gaps)}`);
  assert.ok(over / ticks < 0.04, `overlap on ${(100 * over / ticks).toFixed(1)}% of ticks`);
});

test("deep zone defenders stay on top of verticals", () => {
  const over = [];
  for (const coverage of ["cover3", "cover4", "cover2"]) {
    for (const seed of seeds(3)) {
      const s = snap("verts", coverage, seed);
      until(s, s.lastBeat);
      for (const r of s.receivers) {
        if (r.routeKey !== "go") continue;
        const near = s.defense.filter((d) => !d.rush && Math.abs(d.x - r.x) < 8);
        over.push(Math.max(-20, ...near.map((d) => d.y - r.y)));
      }
    }
  }
  assert.ok(over.length >= 12);
  assert.ok(median(over) > -0.5 && median(over) < 6, `median cushion ${median(over)}`);
});

test("with a vertical up each half, each half safety keeps his own", () => {
  for (const concept of ["smash", "verts"]) {
    for (const seed of seeds(6)) {
      const s = snap(concept, "cover2", seed);
      until(s, s.lastBeat);
      const deep = s.defense.filter((d) => d.legs && d.legs.deep);
      assert.equal(deep.length, 2);
      const [a, b] = deep.map((d) => s.deepPlan.get(d.id));
      assert.ok(a && b, `${concept} ${seed}: both have a route`);
      assert.notEqual(a, b, `${concept} ${seed}: both on one route`);
    }
  }
});

test("a post safety who jumps the over gets there", () => {
  const gaps = [];
  for (const seed of seeds(24, 500)) {
    const s = snap("yankee", "cover1", seed);
    const d = s.defense.find((o) => o.role === "FS");
    until(s, s.lastBeat);
    const r = d.ai.jumped;
    if (!r) continue;
    // The ball's flight on, he is where the route has got to.
    const ahead = { x: r.x + r.vx * 0.7, y: r.y + r.vy * 0.7 };
    gaps.push(Math.min(dist(d, r), dist(d, ahead)));
    assert.ok(dist(d, s.byRole.b1) > 5 || dist(d, r) < dist(d, s.byRole.b1), `seed ${seed}: left the post`);
    if (gaps.length >= 4) break;
  }
  assert.ok(gaps.length >= 2, `${gaps.length} jumps`);
  assert.ok(median(gaps) < 4, `${median(gaps).toFixed(1)} yd off the over`);
});

test("a defender running with a receiver runs through a ball taken in stride", () => {
  assert.equal(typeof ballSteer, "function");
  const ends = [];
  const gaps = [];
  for (const seed of seeds(6)) {
    const s = snap("verts", "cover1", seed);
    until(s, s.lastBeat);
    const r = s.byRole.f1;
    const d = s.defense.find((o) => manOf(s, o) === r);
    assert.ok(command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) }));
    for (let i = 0; i < 120 && s.phase === "live"; i++) step(s);
    assert.equal(s.phase, "air");
    let v = 0;
    let gap = 0;
    let logged = false;
    while (s.phase === "air") {
      v = speed(d);
      gap = dist(d, s.ball.target);
      logged ||= d.cover.gaits.at(-1)?.gait === "run";
      step(s);
    }
    assert.ok(logged, "breaking on the ball is logged as a run");
    ends.push(v);
    gaps.push(gap);
  }
  assert.ok(median(ends) > COVER.ballEnd, `arrives at ${median(ends)} yd/s`);
  assert.ok(median(gaps) < 2.5, `arrives ${median(gaps)} yd off`);
});

test("underneath defenders read a throw near the line sooner", () => {
  // How fast the nearest underneath man closes on the ball as it arrives.
  const play = (seed, reads) => {
    const s = snap("verts", "cover3", seed);
    until(s, 2.2);
    const r = s.receivers.find((o) => o.routeKey === "checkdown");
    assert.ok(r, "verts has a checkdown");
    const under = s.defense.filter((d) => d.legs && !d.legs.deep);
    const deep = s.defense.find((d) => d.legs && d.legs.deep);
    const usual = under[0].ai.ballReact + 0.18;
    assert.ok(shortReact(s, { ...under[0], vy: 0 }, s.los + 1, r.id, usual) < under[0].ai.ballReact);
    assert.equal(shortReact(s, under[0], s.los + COVER.short.to + COVER.short.fade, r.id, usual), usual);
    assert.equal(shortReact(s, deep, s.los + 1, r.id, usual), usual);
    assert.equal(shortReact(s, under[0], s.los + 1, null, usual), usual);
    if (!reads) for (const d of under) d.legs.reads = false;
    assert.ok(command(s, { type: "throw", id: r.id, throwType: autoThrowType(s, r) }));
    for (let i = 0; i < 120 && s.phase === "live"; i++) step(s);
    assert.equal(s.phase, "air");
    const to = s.ball.target;
    const d = under.slice().sort((a, b) => dist(a, to) - dist(b, to))[0];
    let closing = 0;
    while (s.phase === "air") {
      closing = (d.vx * (to.x - d.x) + d.vy * (to.y - d.y)) / (dist(d, to) || 1);
      step(s);
    }
    if (reads) assert.ok(d.legs.read !== null && d.legs.read < d.ai.ballReact + 0.18, `reads it at ${d.legs.read}`);
    assert.equal(deep.legs.read, null);
    return closing;
  };
  const gain = seeds(6).map((seed) => play(seed, true) - play(seed, false));
  assert.ok(median(gain) > 0.5, `closes ${median(gain)} yd/s faster`);
});

test("zone defenders don't spin all the way round in a second", () => {
  let opened = 0;
  for (const [concept, coverage, formation] of [["spacing", "cover3", "gunEmpty"], ["stick", "cover4", "gunTrey"], ["dagger", "cover3", "gunDoubles"]]) {
    for (const seed of seeds(4)) {
      const s = snap(concept, coverage, seed, { formation });
      const men = s.defense.filter((d) => d.legs).map((d) => ({ d, was: d.facing, turned: [0], most: 0 }));
      until(s, 4, () => {
        for (const m of men) {
          const now = m.turned.at(-1) + angleDiff(m.was, m.d.facing);
          m.was = m.d.facing;
          m.turned.push(now);
          if (m.turned.length > 60) m.most = Math.max(m.most, Math.abs(now - m.turned.at(-61)));
        }
      });
      for (const m of men) {
        assert.ok(m.most < 5, `${concept} ${coverage} ${seed}: ${m.d.role} turns ${m.most.toFixed(2)} rad in a second`);
        if (m.d.cover.openT !== null && m.most > 1.5) opened++;
      }
    }
  }
  assert.ok(opened > 30, `${opened} defenders still turn and run`);
});

test("the same snap plays out the same", () => {
  const play = () => until(snap("yankee", "cover3", 500), 3.5).defense.map((d) => [d.x, d.y, d.cover && d.cover.openT]);
  assert.deepEqual(play(), play());
});

const holder = (s, r) => {
  for (const [id, m] of s.zoneMatch || []) if (m === r) return s.byId[id];
  return null;
};
const zoneOf = (s, d) => s.zones[d.ai.assign.zone];

test("with the receivers gone deep, an underneath zone man stays over the back checking out", () => {
  const across = [];
  for (const coverage of ["cover2", "cover3", "cover4"]) {
    for (const seed of seeds(3)) {
      const s = until(snap("verts", coverage, seed), 3);
      const r = s.receivers.find((o) => o.routeKey === "checkdown");
      const d = s.byId[s.checkOn[r.id]];
      assert.ok(d, `${coverage} ${seed}: nobody over the back`);
      assert.equal(holder(s, r), d);
      assert.ok(d.y > r.y + 1 && d.y - s.los > COVER.check.hold - 1.5, `${coverage} ${seed}: ${(d.y - r.y).toFixed(1)} yd over him`);
      across.push(Math.abs(d.x - r.x));
    }
  }
  assert.ok(median(across) < 4, `${median(across)} yd across from him`);
});

test("a back checking out drifts across and pulls up short", () => {
  const s = snap("verts", "cover3", 1);
  const r = s.receivers.find((o) => o.routeKey === "checkdown");
  const x0 = r.x;
  until(s, 4.6);
  assert.equal(r.status, "settled");
  assert.ok(r.y - s.los > 2 && r.y - s.los < 6, `${(r.y - s.los).toFixed(1)} yd deep`);
  assert.ok(Math.abs(r.x - x0) > 4 && Math.abs(r.x - x0) < 10, `${Math.abs(r.x - x0).toFixed(1)} yd across`);
});

test("a shallow crosser is played from over him, in man and in zone", () => {
  for (const [concept, coverage, t] of [["drive", "cover0", 2.6], ["drive", "cover4", 3], ["dagger", "cover3", 3]]) {
    const gaps = [];
    const over = [];
    for (const seed of seeds(6)) {
      const s = until(snap(concept, coverage, seed), t);
      const r = s.receivers.find((o) => o.routeKey === "shallow");
      const d = s.defense.filter((o) => !o.rush).sort((a, b) => dist(a, r) - dist(b, r))[0];
      gaps.push(dist(d, r));
      over.push(d.y - r.y);
    }
    const most = coverage === "cover0" ? 3 : 4;
    assert.ok(median(gaps) < most, `${concept} ${coverage}: ${median(gaps).toFixed(1)} yd off him`);
    assert.ok(median(over) > 0.8, `${concept} ${coverage}: ${median(over).toFixed(1)} yd over him`);
  }
});

test("in dime somebody has the zone the Will left, and the underneath men don't cross", () => {
  for (const coverage of ["cover2", "cover3", "cover4", "cover6"]) {
    for (const seed of seeds(2)) {
      const s = snap("stick", coverage, seed, { down: 3, togo: 9 });
      assert.ok(s.defense.some((d) => d.role === "DIME"), "dime personnel");
      const under = s.defense.filter((d) => !d.rush && d.ai.assign.t === "zone" && zoneOf(s, d).kind !== "deep");
      assert.equal(new Set(under.map((d) => zoneOf(s, d))).size, under.length, `${coverage}: two men in one zone`);
      for (const a of under) for (const b of under) if (a.x < b.x - 1.5) assert.ok(zoneOf(s, a).lx < zoneOf(s, b).lx, `${coverage}: ${a.role} crosses ${b.role}`);
    }
  }
});

test("a curl-flat man widens with the arrow and hands the stick inside; a seam-flat man sits", () => {
  for (const coverage of ["cover3", "cover4", "cover6"]) {
    for (const seed of seeds(3)) {
      const s = until(snap("stick", coverage, seed), 2.6);
      const out = holder(s, s.byRole.f3);
      const inside = holder(s, s.byRole.f2);
      assert.ok(out && zoneOf(s, out).flatCurl, `${coverage} ${seed}: the curl-flat man has the arrow`);
      assert.ok(inside && !zoneOf(s, inside).flatCurl, `${coverage} ${seed}: an inside man has the stick`);
      assert.deepEqual(JSON.parse(JSON.stringify(s.handed)), s.handed);
    }
  }
  const s = until(snap("stick", "cover3Match", 500), 2.4);
  assert.ok(zoneOf(s, holder(s, s.byRole.f2)).seamFlat, "the seam-flat man keeps the stick");
});

test("a cloud corner takes the flat under a hitch and stays with a slant", () => {
  for (const seed of seeds(3)) {
    const s = until(snap("spacing", "cover2", seed), 2.6);
    const d = holder(s, s.byRole.f3);
    assert.ok(d && zoneOf(s, d).flat, `seed ${seed}: the cloud corner has the flat`);
  }
  for (const seed of seeds(6, 500)) {
    until(snap("slantFlat", "cover2", seed), 2.2, (s) => {
      for (const id in s.handed || {}) assert.ok(!zoneOf(s, s.byId[id]).flat, `seed ${seed}: the cloud corner left his slant`);
    });
  }
});

test("an idle underneath man doesn't run away from his spot as the passer's stare grows", () => {
  let wrong = 0;
  let ticks = 0;
  for (const seed of seeds(4)) {
    const s = snap("stick", "cover3", seed);
    const under = s.defense.filter((d) => d.legs && !d.legs.deep);
    until(s, 1.1, () => {
      for (const d of under) {
        if (s.zoneMatch.has(d.id) || Math.abs(d.legs.x - d.x) < 1) continue;
        ticks++;
        if (d.vx * Math.sign(d.legs.x - d.x) < -1) wrong++;
      }
    });
  }
  assert.ok(ticks > 50 && wrong / ticks < 0.05, `${wrong} of ${ticks} ticks`);
});
