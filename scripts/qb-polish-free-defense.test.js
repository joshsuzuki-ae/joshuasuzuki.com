// How the defense and the receivers answer a freely steered quarterback
// (qb/js/sim/free-scramble-defense.js and its hooks in qb/js/sim/engine.js).
import test from "node:test";
import assert from "node:assert/strict";
import { createSnap, command, step, DT, predictRoute } from "../qb/js/sim/engine.js";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { CONCEPTS, dropFor } from "../qb/js/sim/offense.js";
import { FIELD_WIDTH, END_LINE_OPP } from "../qb/js/sim/field.js";
import { freeReady } from "../qb/js/sim/free-scramble.js";
import { coverageStep } from "../qb/js/sim/coverage.js";
import { rushStep } from "../qb/js/sim/rush.js";
import { DEFEND, freeRush, freeCover, freeBlock, freeReceiver, freeDrillTarget, freeTackler, freeMiss, freePressure, freeRally } from "../qb/js/sim/free-scramble-defense.js";

// `quiet` puts the rush on the ground, so that the rest can be watched.
function snap(more = {}, { quiet = false } = {}) {
  const s = createSnap({ seed: 42, knobs: KNOBS, los: 50, ballX: FIELD_WIDTH / 2, dir: 1, down: 1, togo: 10, formation: "gunDoubles", concept: "verts", kill: "smash", coverage: "cover3", auto: true, scramble: true, freeScramble: true, ...more });
  command(s, { type: "snap" });
  if (quiet) for (const r of s.rushers) r.down = 99;
  return s;
}
const steer = (s, x, y, pace) => command(s, pace === undefined ? { type: "move", x, y, manual: true } : { type: "move", x, y, manual: true, pace });
function wait(s, sec, until = () => false) {
  for (let i = 0; i < Math.round(sec / DT) && s.phase === "live" && !until(s); i++) step(s);
  return s;
}
function go(s, x, y, sec, pace, until) {
  steer(s, x, y, pace);
  return wait(s, sec, until);
}
const stop = (s, sec = 0.5) => go(s, 0, 0, sec);
const gap = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const awake = (s) => !!s.free && !!s.free.def && s.free.def.awake !== null;
const off = (s) => s.qb.x - s.ballX;
const depth = (s) => s.los - s.qb.y;
const set = (more, o) => {
  const s = snap(more, o);
  return wait(s, s.drop.setTime + 0.2);
};
const cover = (s) => s.defense.filter((d) => !d.rush && d.ai.assign);
const men = (s) => s.free.def.men;
const chasing = (s) => cover(s).filter((d) => men(s)[d.id] && men(s)[d.id].chase !== null);
const out = (s) => !!s.scramble;
const tuned = (over, fn) => {
  const was = { ...DEFEND };
  Object.assign(DEFEND, over);
  try {
    return fn();
  } finally {
    Object.assign(DEFEND, was);
  }
};

test("the hooks do nothing before he is steered", () => {
  const s = set();
  assert.equal(s.free, undefined);
  const r = s.rushers[0];
  assert.equal(freeRush(s, r, DT), false);
  assert.equal(freeCover(s, cover(s)[0], DT, {}), false);
  assert.equal(freeBlock(s, s.blockers[0], DT), false);
  assert.equal(freeReceiver(s, s.receivers[0], DT), false);
  assert.equal(freeDrillTarget(s, s.receivers[0], 1), null);
  assert.equal(freeTackler(s), null);
  assert.equal(freeTackler(s, {}), undefined);
  assert.equal(freeMiss(s, r), 0.28);
  assert.equal(freePressure(s, null), null);
  assert.equal(freeRally(s, cover(s)[0]), false);
});

test("pocket steps leave the defense asleep", () => {
  for (const formation of ["gunDoubles", "ucDoubles"]) {
    for (const [x, y] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const s = set({ formation }, { quiet: true });
      stop(go(s, x, y, 0.15), 0.2);
      stop(go(s, x, y, 0.12), 0.4);
      assert.ok(s.free.def, "the defense is watching");
      assert.ok(!awake(s), `${formation} two taps ${x},${y}`);
      assert.equal(freeRush(s, s.rushers[0], DT), false);
      assert.equal(freePressure(s, null), null);
      assert.equal(s.free.threat, null);
    }
    // A tap during the drop, and shuffling back and forth.
    const s = snap({ formation }, { quiet: true });
    wait(s, 2, freeReady);
    stop(go(s, 1, 0, 0.12), 1);
    for (let i = 0; i < 4; i++) stop(go(s, i % 2 ? -1 : 1, 0, 0.3, 0), 0.1);
    assert.ok(!awake(s), `${formation} shuffling`);
    // The engine's own climb after a step is pocket footwork too.
    const c = stop(go(set({ formation }, { quiet: true }), 1, 0, 0.12), 0.3);
    assert.ok(command(c, { type: "climb" }));
    wait(c, 0.8);
    assert.ok(!awake(c), `${formation} climb`);
  }
});

test("a break out of the pocket wakes the defense before he has left it", () => {
  const s = go(set({}, { quiet: true }), 1, 0, 2, 1, awake);
  assert.ok(awake(s));
  assert.ok(!s.scramble);
  assert.equal(s.free.def.side, 1);
  // Settled again inside the pocket, it stands down.
  stop(s, 1.2);
  assert.ok(!s.scramble);
  assert.ok(!awake(s));
});

test("under pressure a step one way and a run back the other wakes them sooner", () => {
  const wake = (pressed) =>
    tuned({ pressed }, () => {
      const s = go(set({}, { quiet: true }), -1, 0, 0.3, 1);
      const t0 = s.t;
      go(s, 1, 0, 2, 1, awake);
      assert.ok(awake(s) && !s.scramble);
      return s.t - t0;
    });
  assert.ok(wake(99) < wake(-1) - 0.1);
});

test("at any pace the defense reads where he is and where he is going", () => {
  const q = { quiet: true };
  // Walking out.
  const s = go(set({}, q), 1, 0, 3, 0, awake);
  assert.ok(awake(s) && !s.scramble, "walk out");
  assert.ok(Math.hypot(s.qb.vx, s.qb.vy) < DEFEND.wakeSpeed);
  assert.equal(s.free.def.side, 1);
  // Tapping out, with pauses between.
  const t = set({}, q);
  for (let i = 0; i < 12 && !awake(t); i++) {
    go(t, -1, 0, 0.15, undefined, awake);
    if (!awake(t)) stop(t, 0.3);
  }
  assert.ok(awake(t) && !t.scramble, "taps out");
  assert.equal(t.free.def.side, -1);
  // Walking up to the line and walking back.
  const u = go(set({}, q), 0, 1, 3, 0, awake);
  assert.ok(awake(u) && depth(u) > 1, "walk up");
  const b = go(set({}, q), 0, -1, 3, 0, awake);
  assert.ok(awake(b) && !b.scramble, "walk back");
  // Heading back in from out wide is no break.
  const wakeAt = DEFEND.driftOut;
  tuned({ driftOut: 99 }, () => {
    const w = stop(go(set({}, q), 1, 0, 3, 0, (z) => off(z) > 3.4));
    DEFEND.driftOut = wakeAt;
    go(w, -1, 0, 0.4, 0);
    assert.ok(!awake(w), "coming back in");
  });
});

test("the edge rusher sheds his block and keeps contain", () => {
  for (const pace of [1, 0]) {
    const s = go(set(), 1, 0, 3, pace, awake);
    assert.ok(awake(s));
    const D = s.free.def;
    assert.equal(D.escape, false);
    const edge = s.byId[D.edge];
    assert.ok(edge && edge.x > s.ballX, "the contain man is on his side");
    const b = s.byId[edge.rush.blockerId];
    const was = edge.rush.phase;
    wait(s, 1.2, () => edge.rush.phase === "free");
    assert.equal(edge.rush.phase, "free");
    if (b) assert.equal(b.block.engaged, false);
    if (was === "engaged") assert.ok(edge.rush.engagedT >= edge.rush.winT - 1e-6);
    assert.ok(D.cutAny, "he came off early");
    // That early shed doesn't pass for pressure that drove him out.
    wait(s, 2, out);
    if (s.scramble) assert.equal(s.free.left.pressure, "clean");
  }
  // The rest come off their blocks too, each after a beat.
  const s = go(set(), 1, -0.2, 3, 1, out);
  const times = Object.values(men(s)).map((m) => m.on);
  assert.ok(new Set(times).size > 3, "recognition varies");
  wait(s, 2.5);
  assert.ok(s.phase !== "live" || s.rushers.every((r) => r.rush.phase === "free"));
});

test("fleeing and dodging are run down", () => {
  const held = (seed, fn) => {
    const s = snap({ seed });
    wait(s, 10, fn);
    return s.t;
  };
  const flee = (s) => {
    if (freeReady(s)) steer(s, 0, -1);
  };
  const dodge = (s) => {
    if (s.pressure.ttc > 1.2 && !s.free) return;
    const r = s.rushers.reduce((a, b) => (gap(a, s.qb) < gap(b, s.qb) ? a : b));
    const dx = s.qb.x - r.x;
    const dy = Math.min(s.qb.y - r.y, 0.2);
    steer(s, Math.abs(off(s)) > 15 ? -Math.sign(off(s)) : dx || 1, depth(s) > 16 ? 0 : dy);
  };
  let a = 0;
  let f = 0;
  let d = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    a += held(seed);
    f += held(seed, flee);
    d += held(seed, dodge);
  }
  assert.ok((f - a) / 6 < 2, `fleeing adds ${(f - a) / 6}`);
  assert.ok((d - a) / 6 < 2.2, `dodging adds ${(d - a) / 6}`);
  // Deep behind his drop the chase stays on him whichever way he cuts.
  const s = go(set({}, { quiet: true }), 0, -1, 3, 1, (z) => z.setPoint.y - z.qb.y > 9);
  go(s, 1, 0, 0.6, 1);
  assert.ok(s.free.def.flee > 0.3);
});

test("leaving a boot's roll wakes the defense, and following it doesn't", () => {
  const concept = Object.keys(CONCEPTS).find((k) => dropFor(k, "ucDoubles") === "paBoot");
  const boot = () => wait(snap({ concept, formation: "ucDoubles" }, { quiet: true }), 3, freeReady);
  const s = boot();
  go(s, s.bootSide, 0, 2, 1, (z) => off(z) * z.bootSide > 9);
  assert.ok(!awake(s));
  const b = boot();
  go(b, 0, -1, 3, 1, awake);
  assert.ok(awake(b) && !b.scramble);
});

test("turning up out of a boot's roll brings the defenders over that side down", () => {
  for (const coverage of ["cover3", "cover1", "cover4"]) {
    const s = wait(snap({ concept: "paBoot", formation: "ucDoubles", coverage }, { quiet: true }), 3, (z) => z.t >= z.drop.setTime);
    const x = s.bootSide * 0.4;
    go(s, x, 1, 2, 1, awake);
    assert.ok(awake(s) && !s.scramble && depth(s) > 3, `${coverage} read early`);
    go(s, x, 1, 1, 1, (z) => chasing(z).length >= 2);
    assert.ok(chasing(s).length >= 2 && !s.qbRunner, `${coverage} defenders come before he crosses`);
    assert.ok(chasing(s).every((d) => men(s)[d.id].why === "fit"));
    // Pulled up, they go back to their coverage.
    go(s, s.bootSide, -0.3, 1.2, 1, (z) => z.free.threat === null);
    assert.equal(s.free.threat, null);
    assert.equal(chasing(s).length, 0, `${coverage} let go`);
  }
  // Carried on, he is met well short of a long run.
  const s = wait(snap({ concept: "paBoot", formation: "ucDoubles" }, { quiet: true }), 3, (z) => z.t >= z.drop.setTime);
  go(s, s.bootSide * 0.4, 1, 8, 1);
  assert.ok(s.phase !== "live" && s.qb.y - s.los < 15, `gained ${s.qb.y - s.los}`);
});

test("on a screen the defense leaves the screen for a quarterback who takes off", () => {
  const calls = [{ concept: "teScreen", formation: "aceTwins" }, { concept: "rbScreen" }, { concept: "bubbleScreen" }];
  for (const call of calls) {
    const s = wait(snap(call, { quiet: true }), 1.4);
    assert.ok(s.screen, call.concept);
    const side = -s.screen.side;
    // (He takes longer to get going now, and the far side is out of range.)
    if (call.concept === "bubbleScreen") s.qb.x += side * 2;
    go(s, side, 0, 3, 1, out);
    go(s, side, 0, 1, 1, (z) => chasing(z).length >= 2);
    assert.ok(chasing(s).length >= 2 && !s.qbRunner, `${call.concept} rallies`);
    assert.equal(s.free.def.ripe, 0);
    for (const d of chasing(s)) assert.ok(freeRally(s, d));
    // A block made now holds only briefly, and he isn't taken again at once.
    const d = chasing(s)[0];
    d.blockedUntil = s.t + 3;
    wait(s, DT);
    assert.ok(d.blockedUntil <= s.t + DEFEND.scrHold);
    d.blockedUntil = s.t + 3;
    wait(s, DT);
    assert.ok(d.blockedUntil <= s.t);
  }
  // A rusher who had read the screen comes back for him.
  const s = wait(snap(calls[0]), 1.4);
  for (const r of s.rushers) r.down = 99;
  go(s, -s.screen.side, 0, 3, 1, out);
  wait(s, 0.5);
  const r = s.rushers[0];
  Object.assign(r.rush, { readsScreen: true, phase: "free", blockerId: null });
  r.down = 0;
  assert.ok(s.screen.releasedAt != null);
  assert.equal(freeRush(s, r, DT), true);
  // Other concepts keep their own answer.
  assert.equal(go(set({}, { quiet: true }), 1, 0, 2, 1, awake).free.def.fit, null);
});

test("attacking the line raises the threat and brings defenders up", () => {
  const s = go(set({}, { quiet: true }), 1, 0, 3, 1, (z) => off(z) > 8);
  assert.equal(s.free.threat, null);
  go(s, 0.3, 1, 2, 1, (z) => z.free.threat !== null);
  assert.ok(s.free.threat !== null && !s.qbRunner);
  go(s, 0.3, 1, 2, 1, (z) => chasing(z).length > 0 || depth(z) < 1.5);
  assert.ok(chasing(s).length > 0, "a defender triggers");
  assert.ok(chasing(s).length <= DEFEND.trigMax + 1 + DEFEND.bTrig);
  // Pulling up clears it.
  go(s, 0, -1, 1, 1);
  assert.equal(s.free.threat, null);
});

test("a coverage defender can bring him down behind the line", () => {
  tuned({ miss: 0, missSide: 0, missMax: 0 }, () => {
    const s = go(set({}, { quiet: true }), 1, 0, 3, 1, out);
    const d = cover(s)[0];
    d.x = s.qb.x + 0.4;
    d.y = s.qb.y;
    assert.equal(freeTackler(s), d);
    step(s);
    assert.ok(s.struggle || s.result, "brought down");
    wait(s, 3);
    assert.equal(s.result.kind, "sack");
    assert.equal(s.result.by, d.id);
  });
});

test("zones drift with him and man defenders stay on their men", () => {
  const q = { quiet: true };
  const mean = (ds) => ds.reduce((a, d) => a + d.x, 0) / ds.length;
  const roll = (dir) => {
    const s = go(set({}, q), dir, 0, 3, 1, (z) => Math.abs(off(z)) > 11);
    return stop(s, 1.5);
  };
  const right = roll(1);
  const left = roll(-1);
  assert.ok(mean(cover(right)) - mean(cover(left)) > 6, `drift ${mean(cover(right)) - mean(cover(left))}`);

  const s = go(set({ coverage: "cover1" }, q), 1, 0, 3, 1, (z) => off(z) > 10);
  stop(s, 1.5);
  // (A backer who hugs a back that stayed in has left him already.)
  const pairs = cover(s).filter((d) => d.ai.assign.t === "man" && !d.ai.assign.hug && men(s)[d.id].chase === null).map((d) => [d, s.byId[d.ai.assign.targetId]]).filter(([, r]) => r && r.status !== "blocking");
  assert.ok(pairs.length >= 2);
  const avg = pairs.reduce((a, [d, r]) => a + gap(d, r), 0) / pairs.length;
  assert.ok(avg < 4, `man gap ${avg}`);
});

test("receivers spread through his vision and go where the lead expects", () => {
  for (const coverage of ["cover3", "cover1"]) {
    const s = go(set({ coverage }, { quiet: true }), 1, 0, 3, 1, (z) => off(z) > 9);
    stop(s, 1);
    const recs = s.receivers.filter((r) => freeDrillTarget(s, r));
    assert.ok(recs.length >= 3);
    const spots = recs.map((r) => freeDrillTarget(s, r));
    for (let i = 0; i < spots.length; i++) {
      assert.ok(spots[i].y > s.los);
      for (let j = i + 1; j < spots.length; j++) assert.ok(gap(spots[i], spots[j]) > 3, "spots apart");
    }
    assert.ok(spots.reduce((a, p) => a + p.x, 0) / spots.length > s.ballX + 3, "toward his side");
    const guess = recs.map((r) => predictRoute(r, 0.5, s));
    wait(s, 0.5);
    const err = recs.reduce((a, r, i) => a + gap(r, guess[i]), 0) / recs.length;
    assert.ok(err < 1, `${coverage} lead error ${err}`);
  }
});

test("the drill keeps a deep man, who climbs on while he has room", () => {
  const drill = (more) => {
    const s = go(set(more, { quiet: true }), 1, 0, 3, 1, (z) => off(z) > 9);
    stop(s, 0.5);
    const D = s.free.def.drill;
    const id = Object.keys(D).find((k) => D[k].slot === 0);
    return { s, r: s.byId[id], rail: D[id] };
  };
  for (const concept of ["verts", "smash", "mesh"]) {
    const { s, r, rail } = drill({ concept });
    assert.ok(r && r.pos !== "RB", `${concept} has a deep man`);
    assert.ok(rail.y - s.los >= 20);
    wait(s, 2);
    assert.ok(r.y - s.los > 19, `${concept} deep man at ${r.y - s.los}`);
  }
  // With room he keeps climbing, and the lead knows where to.
  tuned({ railRoom: -1 }, () => {
    const { s, r, rail } = drill({ concept: "smash" });
    assert.ok(rail.climbs);
    const y0 = rail.y;
    const guess = predictRoute(r, 1.5, s);
    wait(s, 1.5);
    assert.ok(rail.y > y0 + 3);
    assert.ok(gap(r, guess) < 1.5, `lead error ${gap(r, guess)}`);
    wait(s, 1.5);
    assert.ok(r.y - s.los > DEFEND.rail + 4);
  });
  // Capped, he stays at the rail's depth.
  tuned({ railRoom: 99 }, () => {
    const { s, rail } = drill({ concept: "smash" });
    assert.ok(!rail.climbs);
    wait(s, 2);
    assert.ok(Math.abs(rail.y - s.los - DEFEND.rail) < 0.5);
  });
  // Near the goal line he stays in the end zone.
  const { s, r } = drill({ los: 85 });
  wait(s, 2);
  assert.ok(r.y < END_LINE_OPP);
});

test("missed tackles are believable", () => {
  const s = go(set({}, { quiet: true }), 1, 0, 3, 1, out);
  const D = s.free.def;
  const d = cover(s)[0];
  const at = (dx, dy) => {
    d.x = s.qb.x + dx;
    d.y = s.qb.y + dy;
    return freeMiss(s, d);
  };
  assert.ok(D.grace > 0 && at(0, 0.8) <= DEFEND.graceMax, "a fresh break earns some grace");
  D.grace = 0;
  const front = at(0.8, 0);
  const side = at(0, 0.8);
  const back = at(-0.8, 0);
  assert.ok(side > front && front > back && back > 0);
  assert.ok(side <= DEFEND.missMax);
  D.escapes = 1;
  assert.ok(at(0, 0.8) < side);
  D.escapes = 0;
  D.long = 1;
  assert.ok(at(0, 0.8) < side);
});

test("a running quarterback is pursued and tackled", () => tuned({ bust: 0 }, () => {
  let total = 0;
  let n = 0;
  for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
    const s = set({ seed, coverage: seed % 2 ? "cover3" : "cover1" }, { quiet: true });
    go(s, 1, 0, 3, 1, (z) => off(z) > 8);
    go(s, 0.5, 1, 3, 1, (z) => z.qbRunner);
    if (!s.qbRunner) continue;
    go(s, 0, 1, 1.5, 1);
    if (s.phase === "live") assert.ok(chasing(s).length >= cover(s).length - 1, "everyone pursues");
    wait(s, 10);
    assert.equal(s.result.kind, "scramble");
    total += s.result.yards;
    n++;
  }
  assert.ok(n >= 5);
  assert.ok(total / n > 2 && total / n < 20, `yards a run ${total / n}`);
}));

test("now and then the defense fits a run poorly and he breaks away", () => {
  const crossed = (z) => z.qbRunner && z.free.def.runAt !== null;
  const runs = (bust) => tuned({ bust }, () => {
    let total = 0;
    let n = 0;
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      const s = set({ seed, coverage: seed % 2 ? "cover3" : "cover1" }, { quiet: true });
      go(s, 1, 0, 3, 1, (z) => off(z) > 8);
      go(s, 0.5, 1, 3, 1, crossed);
      if (!crossed(s)) continue;
      assert.equal(s.free.def.bust, bust > 0);
      go(s, 0, 1, 12, 1);
      assert.equal(s.result.kind, "scramble");
      total += s.result.yards;
      n++;
    }
    assert.ok(n >= 4);
    return total / n;
  });
  const plain = runs(0);
  const poor = runs(1);
  assert.ok(poor > plain + 8, `${poor} yards against ${plain}`);
  assert.ok(DEFEND.bust > 0 && DEFEND.bust < 0.15);
  // Never on a screen or a sneak.
  tuned({ bust: 1 }, () => {
    const s = wait(snap({ concept: "rbScreen" }, { quiet: true }), 1.4);
    go(s, -s.screen.side, 0, 3, 1, out);
    go(s, -s.screen.side * 0.4, 1, 3, 1, crossed);
    assert.ok(crossed(s));
    assert.equal(s.free.def.bust, false);
    const k = wait(snap({ formation: "ucDoubles" }, { quiet: true }), 2, freeReady);
    go(k, 0, 1, 3, 1, crossed);
    assert.ok(crossed(k) && k.free.def.sneak);
    assert.equal(k.free.def.bust, false);
  });
});

test("a sneak from under center is met at once", () => {
  let sacks = 0;
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const s = wait(snap({ seed, formation: "ucDoubles" }), 2, freeReady);
    go(s, 0, 1, 1, 1, awake);
    assert.ok(awake(s) && depth(s) > 0.3);
    wait(s, 10);
    if (s.result.kind === "sack" || s.result.yards < 6) sacks++;
  }
  assert.ok(sacks >= 4, `${sacks} of 6 stopped`);
});

test("what the defense knows is plain data", () => {
  const s = go(set(), 1, 0, 3, 1, out);
  wait(s, 0.5);
  const D = s.free.def;
  assert.deepEqual(structuredClone(D), D);
  for (const v of Object.values(DEFEND)) assert.ok(Number.isFinite(v));
});

test("coverage stays inside the sideline and walks back from outside it", () => {
  for (const side of [-1, 1]) {
    const s = go(set({}, { quiet: true }), side, 0, 3, 1, out);
    wait(s, 0.8);
    const at = (x) => (side < 0 ? x : FIELD_WIDTH - x);
    const inside = (d) => (side < 0 ? d.x : FIELD_WIDTH - d.x);
    for (const d of cover(s)) {
      Object.assign(men(s)[d.id], { chase: s.t, why: "hunt" });
      Object.assign(d, { x: at(0.5), y: s.qb.y, vx: side * 8, vy: 0 });
      assert.ok(freeCover(s, d, DT, {}));
      assert.ok(inside({ x: d.x + d.vx * DT }) > 0.35, "held inside the floor");
      Object.assign(d, { x: at(-0.7), vx: 0, vy: 0 });
      coverageStep(s, d, DT);
      assert.ok(Math.abs(d.vx) < 12, `walks back at ${d.vx}`);
    }
  }
});

test("a step in the drop leaves every assigned rusher to his blocker", () => {
  for (const seed of [1, 2, 3, 4, 5, 6]) for (const x of [-1, 1]) {
    const s = wait(snap({ seed, formation: "ucDoubles" }), 2, freeReady);
    stop(go(s, x, 0, 0.25), 1.2);
    assert.ok(s.free);
    for (const r of s.rushers) if (r.rush.blockerId && !r.rush.contain) assert.notEqual(r.rush.phase, "approach", `seed ${seed} ${r.id}`);
  }
  // Level with his blocker and sliding past him, he is picked up.
  const s = wait(snap({ formation: "ucDoubles" }), 2, freeReady);
  go(s, 1, 0, 0.1);
  const r = s.rushers.find((z) => z.rush.blockerId);
  const b = s.byId[r.rush.blockerId];
  Object.assign(r.rush, { phase: "approach" });
  Object.assign(r, { x: b.x + 1.8, y: b.y });
  rushStep(s, r, DT);
  assert.equal(r.rush.phase, "engaged");
  assert.ok(b.block.engaged);
});

test("ordinary ways out under pressure are eased", () => {
  const eased = (pressed, fn) => tuned({ pressed }, () => fn(set({}, { quiet: true })));
  const slant = (s) => go(s, 1, 1, 2, 1, (z) => (awake(z) && z.free.def.angle > 0.5) || depth(z) < 2);
  const s = eased(99, slant);
  const D = s.free.def;
  assert.ok(D.escape && D.angle > 0.5);
  const r = s.rushers[0];
  Object.assign(r, { x: s.qb.x + 0.6, y: s.qb.y + 0.6 });
  const first = freeMiss(s, r);
  D.escapes = 1;
  assert.ok(freeMiss(s, r) < first);
  assert.equal(tuned({ angleSoon: -1, angleFrom: 99 }, () => eased(-1, slant)).free.def.angle, 0, "not early from a clean pocket");
  const late = tuned({ angleSoon: -1 }, () => eased(-1, (z) => slant(wait(z, 5, (w) => w.t > Math.max(w.lastBeat, DEFEND.angleFrom)))));
  assert.ok(!late.free.def.escape && late.free.def.angle > 0.5, "but after the progression");
  const sunk = (s) => wait(go(stop(go(s, 0, -1, 2, 0, (z) => z.setPoint.y - z.qb.y > 1), 0.2), 1, 0, 2, 1, awake), 0.1);
  assert.ok(eased(99, sunk).free.def.sink > 0.5);
  assert.equal(eased(99, (z) => wait(go(z, 1, 0, 2, 1, awake), 0.1)).free.def.sink, 0);
  // Fleeing deep earns none of it.
  const deep = eased(99, (z) => go(go(z, 0, -1, 3, 1, (w) => w.setPoint.y - w.qb.y > 5), 1, 0, 0.3, 1));
  assert.equal(deep.free.def.sink, 0);
});

test("an assisted run after a tap is read as one", () => {
  const s = tuned({ pressed: 99 }, () => {
    const z = stop(go(set({}, { quiet: true }), 1, 0, 0.12), 0.3);
    assert.ok(command(z, { type: "run" }));
    return wait(z, 1, awake);
  });
  assert.ok(s.free.def.aid && s.free.def.escape);
  wait(s, 0.5);
  assert.equal(chasing(s).length, 0, "coverage doesn't jump the early tuck");
  assert.equal(go(set({}, { quiet: true }), 1, 0, 2, 1, awake).free.def.aid, false);
});

test("an escape from pressure makes chasers miss for a while", () => {
  const s = tuned({ pressed: 99 }, () => go(set({}, { quiet: true }), 1, 0.3, 2, 1, awake));
  const D = s.free.def;
  assert.ok(D.escape && D.grace > 0.8);
  const d = cover(s)[0];
  Object.assign(d, { x: s.qb.x, y: s.qb.y + 0.8 });
  const first = freeMiss(s, d);
  assert.ok(first > DEFEND.missMax && first <= DEFEND.graceMax);
  D.escapes = 1;
  assert.ok(freeMiss(s, d) < first);
  D.escapes = 0;
  // It is spent after a while, and fleeing deep earns none.
  D.awake -= DEFEND.graceFor + DEFEND.bGraceFor + DEFEND.graceFade + 0.1;
  wait(s, DT);
  assert.equal(D.grace, 0);
  const deep = tuned({ pressed: 99 }, () => go(go(set({}, { quiet: true }), 0, -1, 3, 1, (w) => w.setPoint.y - w.qb.y > 5), 1, 0, 0.2, 1));
  assert.equal(deep.free.def.grace, 0);
});

test("a break out of the drop from under center gets some grace", () => {
  const s = go(wait(snap({ formation: "ucDoubles" }, { quiet: true }), 2, freeReady), 1, 0.2, 2, 1, awake);
  assert.ok(s.free.def.dropOut && s.free.def.grace > 0.5);
  assert.equal(go(set({}, { quiet: true }), 1, 0, 2, 1, awake).free.def.dropOut, false);
});

test("on a screen an assisted move after a tap is met a little later", () => {
  const s = stop(go(wait(snap({ concept: "rbScreen" }, { quiet: true }), 1.4), 1, 0, 0.12), 0.3);
  assert.ok(command(s, { type: "run" }));
  wait(s, 1, awake);
  assert.ok(s.free.def.aid);
  wait(s, DEFEND.graceAid * 0.8);
  assert.equal(chasing(s).length, 0);
});

test("an assisted run with no steering goes on the same feet", () => {
  const tuck = (s) => {
    wait(s, s.drop.setTime + 0.3);
    assert.ok(command(s, { type: "run" }));
    return wait(s, 0.3);
  };
  const s = tuck(snap({}, { quiet: true }));
  assert.ok(s.free && s.free.tuck);
  assert.ok(s.free.def.awake !== null && s.free.def.aid, "the defense reads it as an assisted run");
  wait(s, 3, (q) => q.qbRunner);
  assert.ok(s.qbRunner && s.scramble);
  wait(s, 10);
  assert.equal(s.result.kind, "scramble");

  // Called for as soon as it is allowed, and out of an assisted escape.
  const soon = snap({ formation: "ucDoubles" }, { quiet: true });
  wait(soon, 3, (q) => command(q, { type: "run" }));
  assert.ok(soon.tucked);
  wait(soon, 2, (q) => !!q.free);
  assert.ok(soon.free && soon.free.tuck);
  const out = wait(snap({}, { quiet: true }), 2);
  assert.ok(command(out, { type: "escape", dir: 1 }));
  wait(out, 0.5);
  assert.equal(out.free, undefined, "the escape itself is as it was");
  assert.ok(command(out, { type: "run" }));
  wait(out, 0.2);
  assert.ok(out.free && out.free.tuck);

  // After a tap, and without free scrambling, nothing is marked.
  const tapped = go(go(wait(snap({}, { quiet: true }), 2), 1, 0, 0.1), 0, 0, 0.3);
  assert.ok(command(tapped, { type: "run" }));
  wait(tapped, 0.2);
  assert.equal(tapped.free.tuck, undefined);
  assert.equal(tuck(snap({ freeScramble: false }, { quiet: true })).free, undefined);
});
