// The ball on the measured model: flight spread, leads, contests at the
// catch and the picture of who is open (qb/js/sim/ball.js, ball-read.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, leadPoint, leadArm, autoThrowType, catchContest, readSnapshot } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import { createRng } from "../qb/js/sim/rng.js";
import { FLIGHT, AIM, CATCH, wideShare, helpOf, tightCost, unsetFeet, aheadOfBreak, fitTime, flightTime, throwFeel, feelArm, ballHeightAt, launch, meetSpot, inFlightContest, resolveCatch } from "../qb/js/sim/ball.js";
import { roomAt, lateFor } from "../qb/js/sim/ball-read.js";

function snap(more = {}, clear = true) {
  const s = createSnap({ seed: 42, knobs: KNOBS, los: 30, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "verts", kill: "smash", coverage: "cover3", auto: true, ...more });
  command(s, { type: "snap" });
  if (clear) {
    for (const d of s.defense) d.down = 99;
    s.rushers = [];
  }
  return s;
}
function until(s, t) {
  for (let i = 0; i < 1000 && s.phase === "live" && s.t < t; i++) step(s);
  return s;
}
function release(s, id, throwType) {
  assert.ok(command(s, { type: "throw", id, throwType }));
  for (let i = 0; i < 120 && s.phase === "live"; i++) step(s);
  assert.equal(s.phase, "air");
  return s.ball;
}
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

test("bullet, touch and lob keep their order at every distance, for every throw", () => {
  const leans = [0, ...Object.values(FLIGHT.route)];
  for (let d = 4; d <= 62; d += 2) {
    assert.ok(flightTime("bullet", d) < flightTime("touch", d) && flightTime("touch", d) < flightTime("lob", d), `${d} yd`);
    for (const lean of [Math.min(...leans), 0, Math.max(...leans)]) {
      for (let pace = -FLIGHT.most; pace <= FLIGHT.most; pace += 0.2) {
        const f = { arm: 1, pace, lean, dz: 0 };
        const [b, t, l] = ["bullet", "touch", "lob"].map((k) => flightTime(k, d, feelArm(f, k, d)));
        assert.ok(b < t && t < l, `${d} yd, pace ${pace.toFixed(1)}`);
      }
    }
  }
});

test("throws in play spread about the measured fit, wider short than deep", () => {
  const spread = (d) => {
    const xs = [];
    for (let i = 0; i < 1500; i++) {
      const f = throwFeel({ physics: 2, setup: { seed: i } }, "o_X");
      xs.push(flightTime("bullet", d, feelArm(f, "bullet", d)) / fitTime(d));
    }
    xs.sort((a, b) => a - b);
    return { mid: xs[750], lo: xs[150], hi: xs[1350] };
  };
  const short = spread(15);
  const deep = spread(50);
  assert.ok(short.mid > 0.94 && short.mid < 1.03, `median ${short.mid}`);
  assert.ok(short.hi - short.mid > short.mid - short.lo, "the slow tail is longer");
  assert.ok(short.hi - short.lo > 0.2 && short.hi - short.lo < 0.4);
  assert.ok(deep.hi - deep.lo < (short.hi - short.lo) * 0.8);
  assert.equal(feelArm(throwFeel({ physics: 1 }, "o_X"), "bullet", 20), 1);
});

test("the lead and the throw agree on the flight, and the receiver meets the ball", () => {
  for (const [concept, type] of [["verts", "lob"], ["smash", "bullet"], ["dagger", "touch"]]) {
    const s = until(snap({ concept }), 2.4);
    const r = s.byId[s.reads[0].id];
    const b = release(s, r.id, type);
    const d = dist(b.from, b.aim);
    const T = flightTime(b.type, dist(b.from, b.target), leadArm(s, r, b.aim, b.type));
    assert.ok(Math.abs(T - b.T) < 0.002, `${concept}: ${T} against ${b.T} over ${d}`);
    assert.ok(b.catchZ >= 1.3 && b.catchZ <= 2.0);
    assert.equal(b.target.z, b.catchZ);
    assert.ok(Math.abs(ballHeightAt(b, b.T) - b.catchZ) < 1e-6);
    b.target.x = b.aim.x;
    b.target.y = b.aim.y;
    delete b.short;
    while (s.phase === "air") step(s);
    assert.ok(s.catchInfo.dr < 0.8, `${concept}: ${s.catchInfo.dr} yd off`);
  }
});

test("a hurried lob is led as the bullet that leaves his hand", () => {
  const s = until(snap(), 2.2);
  const r = s.receivers.find((x) => x.route && x.route.key === "go");
  assert.equal(autoThrowType(s, r), "lob");
  s.auto = false;
  s.pressure = { ...s.pressure, level: "hurried" };
  const want = leadPoint(s, r, "bullet");
  assert.ok(command(s, { type: "throw", id: r.id, throwType: "lob" }));
  assert.equal(s.ball.type, "bullet");
  assert.ok(dist(s.throwInfo.aim, want) < 1e-9);
});

// A bare catch point.
function atCatch(off = 0, def = null, air = 15, help = null) {
  const s = { physics: 2, t: 1, los: 30, knobs: { ...KNOBS }, qb: { x: 26, y: 23, vx: 0, vy: 0 }, receivers: [], defense: [] };
  const aim = { x: 26, y: 30 + air };
  launch(s, aim, "bullet", { targetId: "r", pressure: "clean", platform: "set", eyeAngle: Math.PI / 2, noError: true }, createRng(1));
  s.ball.target.x += off;
  const P = s.ball.target;
  s.receivers.push({ id: "r", x: P.x, y: P.y, vx: 0, vy: 0, status: "route", attrs: { hands: 0.82 } });
  for (const [i, at] of [def, help].entries()) if (at) s.defense.push({ id: `d${i}`, x: P.x + at[0], y: P.y + at[1], vx: 0, vy: 0, facing: -Math.PI / 2, attrs: { hands: 0.6, reach: 2.9 } });
  return s;
}
function rates(s, n = 3000) {
  const rng = createRng("rates");
  const out = { complete: 0, int: 0, off: 0 };
  for (let i = 0; i < n; i++) {
    const res = resolveCatch(s, rng);
    if (res.kind in out) out[res.kind] += 1 / n;
    if (res.why === "off target") out.off += 1 / n;
  }
  return out;
}

test("a throw well off its aim costs, even when the receiver gets under it", () => {
  const clean = rates(atCatch(0));
  const near = rates(atCatch(CATCH.offFree));
  const wide = rates(atCatch(2.2));
  assert.ok(clean.complete > 0.9);
  assert.equal(near.complete, clean.complete);
  assert.ok(wide.complete < clean.complete - 0.25 && wide.off > 0.25);
});

test("a defender on the ball contests it and can take it", () => {
  const on = rates(atCatch(0, [0.1, -0.2]));
  const by = rates(atCatch(0, [1.2, 0]));
  const off = rates(atCatch(0, [4, 0]));
  assert.ok(on.complete < by.complete && by.complete < off.complete);
  assert.ok(on.int > 0.01 && on.int < 0.5, `int ${on.int}`);
  assert.equal(off.int, 0);
});

test("deep, a defender a stride off still contests it, and a second one helps", () => {
  assert.equal(wideShare(CATCH.wideFrom), 0);
  assert.equal(wideShare(CATCH.wideFrom + CATCH.wideOver), 1);
  assert.equal(helpOf(1, 10), 0);
  assert.equal(helpOf(CATCH.helpAt, 30), 0);
  const one = rates(atCatch(0, [1.1, 0], 30));
  const two = rates(atCatch(0, [1.1, 0], 30, [-1.2, 0]));
  const clear = rates(atCatch(0, [5, 0], 30));
  assert.ok(one.complete < clear.complete - 0.3, `${one.complete} against ${clear.complete}`);
  assert.ok(two.complete < one.complete, `${two.complete} against ${one.complete}`);
  assert.ok(two.int > one.int && rates(atCatch(0, [0.7, 0], 30)).int > 0);
});

test("a throw well ahead of the break, or of the top of the drop, scatters more", () => {
  const s = until(snap({ concept: "dagger" }), 1.5);
  const dig = s.receivers.find((r) => r.route && r.route.key === "daggerDig");
  const quick = s.receivers.find((r) => r.route && r.route.key === "shallow");
  const ready = dig.route.run.readyT;
  assert.ok(Number.isFinite(ready));
  assert.equal(aheadOfBreak({ ...s, t: ready - AIM.guessOver - 0.01 }, dig, 1), 1);
  assert.ok(aheadOfBreak({ ...s, t: ready }, dig, 1) <= AIM.guessIn);
  assert.equal(aheadOfBreak({ ...s, t: ready + 1.5 }, dig, 1), 0);
  assert.equal(aheadOfBreak(s, quick, 1), 0);
  const top = s.drop.setTime;
  assert.equal(unsetFeet({ ...s, t: top }, 20, "set"), null);
  assert.equal(unsetFeet({ ...s, t: top - 0.1 }, 20, "set"), null);
  const set = s.clock.setAt ?? top;
  assert.ok(Math.abs(unsetFeet({ ...s, t: set }, 20, "dropping") - AIM.feet) < 1e-9);
  assert.ok(unsetFeet({ ...s, t: set - 0.15 }, 20, "dropping") > AIM.feet);
  assert.ok(Math.abs(unsetFeet({ ...s, t: top - 0.8 }, 20, "dropping") - AIM.feetMost) < 1e-9);
  assert.equal(unsetFeet({ ...s, t: top - 0.8 }, AIM.feetShort, "dropping"), 0);
  until(s, ready - 0.6);
  const b = release(s, dig.id, "bullet");
  assert.ok(b.guess > 0.5 && b.error.parts.some((p) => p.label === "ahead of his break"));
  const plain = atCatch(1.4);
  const guessed = atCatch(1.4);
  guessed.ball.guess = 1;
  assert.ok(rates(guessed).complete < rates(plain).complete - 0.1);
});

test("a rusher held on a block seldom bats the ball", () => {
  const bats = (phase) => {
    const s = atCatch(0);
    const b = s.ball;
    s.t = b.releaseT + 0.1;
    b.x = b.from.x;
    b.y = b.from.y + 2;
    b.z = 2.3;
    s.defense.push({ id: "d", x: b.x, y: b.from.y + 1.6, vx: 0, vy: 0, facing: -Math.PI / 2, rush: { phase }, attrs: { hands: 0.3, reach: 3 } });
    const rng = createRng("bat");
    let n = 0;
    for (let i = 0; i < 6000; i++) {
      b.touched.length = 0;
      if (inFlightContest(s, rng)) n++;
    }
    return n / 6000;
  };
  const free = bats("free");
  assert.ok(free > 0.01 && free < 0.15, `${free}`);
  assert.ok(bats("engaged") < free * 0.4);
});

test("the picture counts what turning costs a defender", () => {
  const s = until(snap({}, false), 1.8);
  const d = s.defense.find((x) => x.pos === "CB" || x.pos === "S");
  const P = { x: d.x, y: d.y + 8 };
  const toward = roomAt(s, { ...d, vx: 0, vy: 7 }, P, 1.2, 0.3);
  const away = roomAt(s, { ...d, vx: 0, vy: -7 }, P, 1.2, 0.3);
  const across = roomAt(s, { ...d, vx: 7, vy: 0 }, P, 1.2, 0.3);
  assert.ok(toward < 1, `${toward}`);
  assert.ok(across > toward + 1 && away > across, `${toward} ${across} ${away}`);
});

test("reading the field leaves the snap as it was, and an open man reads open", () => {
  const s = until(snap({}, false), 2);
  readSnapshot(s);
  const before = JSON.stringify(s.defense.map((d) => [d.x, d.y, d.vx, d.vy, d.legs, d.cover]));
  const look = readSnapshot(s);
  assert.equal(JSON.stringify(s.defense.map((d) => [d.x, d.y, d.vx, d.vy, d.legs, d.cover])), before);
  assert.ok(look.length >= 3 && look.every((x) => x.open >= 0 && x.open <= 1.4));
  const r = s.byId[s.reads[0].id];
  const c = catchContest(s, r);
  assert.ok(Number.isFinite(c.room) && c.by);
  for (const d of s.defense) Object.assign(d, { x: c.C.x > 26 ? 2 : 50, y: s.los, vx: 0, vy: 0 });
  assert.ok(catchContest(s, r).late > c.late);
  for (const air of [0, 6, 12, 20, 40]) for (let room = 0; room < 10; room += 0.5) assert.ok(lateFor(room + 0.5, air) > lateFor(room, air));
});

test("whether a miss beats the receiver is settled as it leaves, at the same cost", () => {
  const before = rates(atCatch(1.8));
  let made = 0;
  let beaten = 0;
  const n = 3000;
  const rng = createRng("settled");
  for (let i = 0; i < n; i++) {
    const s = atCatch(1.8);
    s.setup = { seed: i };
    const r = s.receivers[0];
    const P = meetSpot(s, r);
    assert.equal(meetSpot(s, r), P);
    Object.assign(r, { x: P.x, y: P.y });
    const res = resolveCatch(s, rng);
    if (s.ball.short.beaten) {
      beaten++;
      assert.ok(res.dr >= CATCH.short - 1e-9 && res.dr <= CATCH.shortMost + 1e-9);
      assert.ok(P.x < s.ball.target.x, "on the side it was aimed at");
      assert.equal(res.why, "off target");
    } else {
      assert.equal(res.dr, 0);
      if (res.kind === "complete") made++;
      else assert.equal(res.why, "dropped");
    }
  }
  assert.ok(beaten > 0);
  assert.ok(Math.abs(made / n - before.complete) < 0.04, `${made / n} against ${before.complete}`);
  const clean = atCatch(CATCH.offFree);
  assert.equal(meetSpot(clean, clean.receivers[0]), clean.ball.target);
  // Thrown straight over him, it still goes by to one side.
  const long = atCatch(0);
  long.ball.target.y += 4;
  for (let i = 0; i < 20; i++) {
    long.setup = { seed: i };
    delete long.ball.short;
    const P = meetSpot(long, long.receivers[0]);
    if (long.ball.short.beaten) assert.ok(Math.abs(P.x - long.ball.target.x) >= CATCH.short * CATCH.shortWide - 1e-9);
  }
});

test("a miss that beats the receiver comes down off him", () => {
  let seen = 0;
  let off = 0;
  for (let seed = 1; seed <= 24; seed++) {
    for (const concept of ["verts", "smash", "dagger", "slantFlat"]) {
      const s = until(snap({ seed, concept }), 1.6 + (seed % 5) * 0.25);
      const r = s.byId[s.reads[seed % s.reads.length].id];
      if (!command(s, { type: "throw", id: r.id, throwType: "bullet" })) continue;
      for (let i = 0; i < 120 && s.phase === "live"; i++) step(s);
      if (s.phase !== "air") continue;
      const b = s.ball;
      const a = seed * 2.4;
      b.target.x = b.aim.x + 2.6 * Math.cos(a);
      b.target.y = b.aim.y + 2.6 * Math.sin(a);
      delete b.short;
      meetSpot(s, r);
      while (s.phase === "air") step(s);
      const ci = s.catchInfo;
      if (!ci || !b.short) continue;
      if (ci.why === "off target") assert.ok(ci.dr >= 0.65, `${concept} ${seed}: ${ci.dr}`);
      if (!b.short.beaten) continue;
      seen++;
      assert.notEqual(ci.kind, "complete");
      if (ci.dr >= 0.65) off++;
    }
  }
  assert.ok(seen >= 20, `${seen}`);
  assert.ok(off >= 0.9 * seen, `${off} of ${seen}`);
});

test("a short throw into a tight window costs more than the contest alone", () => {
  const at = (CATCH.tightFull + CATCH.tightTo) / 2;
  assert.ok(at > CATCH.contest);
  assert.equal(tightCost(at, 5), CATCH.tight);
  for (const [de, air] of [[CATCH.tightFrom, 5], [CATCH.tightOut, 5], [Infinity, 5], [at, CATCH.tightAir + CATCH.tightFade]]) assert.equal(tightCost(de, air), 0);
  assert.ok(tightCost(at + 0.5, 5) < CATCH.tight && tightCost(at + 0.5, 5) > 0);
  const tight = rates(atCatch(0, [at, 0], 5));
  const clear = rates(atCatch(0, [5, 0], 5));
  assert.ok(tight.complete < clear.complete - 0.05 && tight.complete > clear.complete - 0.2, `${tight.complete} against ${clear.complete}`);
  assert.equal(tight.int, 0);
  const s = atCatch(0, [at, 0], 5);
  const rng = createRng("tight");
  const whys = new Set();
  for (let i = 0; i < 500; i++) whys.add(resolveCatch(s, rng).why);
  assert.ok(whys.has("contested") && whys.has("dropped"));
});
