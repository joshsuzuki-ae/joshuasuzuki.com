import test from "node:test";
import assert from "node:assert/strict";
import * as S from "../qb/js/sim/series.js";
import * as Sit from "../qb/js/sim/situations.js";
import { createRng } from "../qb/js/sim/rng.js";

test("play clock resets per NFL Rule 4-6 (40 normal, 25 admin, 30 runoff)", () => {
  const s = S.newSeries({ quarter: 4, clock: 300, los: 25, down: 2, togo: 6, oppTimeouts: 2 });
  assert.deepEqual([s.down, s.togo, s.playClock, s.oppTimeouts], [2, 6, 25, 2]);

  // Normal in-bounds play resets play clock to 40 and keeps game clock running.
  S.applyPlay(s, { kind: "complete", yards: 4, t: 4 });
  assert.equal(s.playClock, 40);
  assert.equal(s.running, true);
  assert.equal(s.clockStart, "running");

  // Incomplete pass stops clock, play clock resets to 40.
  S.applyPlay(s, { kind: "incomplete", yards: 0, t: 3 });
  assert.equal(s.playClock, 40);
  assert.equal(s.running, false);
  assert.equal(s.clockStart, "snap");

  // Timeout resets play clock to 25 (even on a stopped clock, once per dead-ball period).
  assert.equal(S.callTimeout(s, "off"), true);
  assert.equal(s.playClock, 25);
  assert.equal(s.timeouts, 2);
  // Same team cannot call a second timeout in the same dead-ball period (Rule 4-5-1 Item 3).
  assert.equal(S.callTimeout(s, "off"), false);
  assert.equal(s.timeouts, 2);
  // The other team CAN call a timeout in the same dead-ball period (Rule 4-5-1 Item 3).
  assert.equal(S.callTimeout(s, "def"), true);
  assert.equal(s.oppTimeouts, 1);
  assert.equal(S.callTimeout(s, "def"), false);
});

test("out-of-bounds late windows and live-play vs pre-snap two-minute warning (Rule 4-3-2-a, 4-4-h)", () => {
  // Outside late windows: OOB restarts on ready-for-play.
  const early = S.newSeries({ quarter: 4, clock: 330, los: 30 });
  S.applyPlay(early, { kind: "complete", yards: 5, oob: true, t: 4 });
  assert.equal(early.running, true);
  assert.equal(early.clockStart, "ready");

  // Inside last 5:00 of Q4: OOB stops clock until snap.
  const late = S.newSeries({ quarter: 4, clock: 300, los: 30 });
  S.applyPlay(late, { kind: "complete", yards: 5, oob: true, t: 4 });
  assert.equal(late.running, false);
  assert.equal(late.clockStart, "snap");

  // Play snapped at 2:04 that runs 7 s finishes at 1:57, then triggers 2MW (NOT rewound to 2:00).
  const live2m = S.newSeries({ quarter: 4, clock: 124, los: 40 });
  const e = S.applyPlay(live2m, { kind: "run", yards: 4, t: 5 }, { playTime: 7 });
  assert.equal(e.clockEvent, "twoMinute");
  assert.equal(live2m.clock, 117);
  assert.equal(live2m.twoMinute, true);
  assert.equal(live2m.running, false);
  assert.equal(live2m.playClock, 25);

  // Between plays (pre-snap tickClock): stops at exactly 2:00 with 25-s play clock.
  const pre2m = S.newSeries({ quarter: 2, clock: 128, los: 40, running: true, playClock: 40 });
  assert.equal(S.tickClock(pre2m, 10), "twoMinute");
  assert.equal(pre2m.clock, 120);
  assert.equal(pre2m.running, false);
  assert.equal(pre2m.playClock, 25);
});

test("real-time tickClock orders game events before play-clock delay and expires cleanly", () => {
  // Game clock reaches 0:00 in Q4 before play clock reaches 0: expires game, no delay foul.
  const end = S.newSeries({ quarter: 4, clock: 8, los: 50, running: true, playClock: 20 });
  assert.equal(S.tickClock(end, 10), "expired");
  assert.equal(end.clock, 0);
  assert.equal(end.over.kind, "clock");

  // Play clock reaches 0 before game clock reaches 2:00: fires "delay".
  const del = S.newSeries({ quarter: 4, clock: 150, los: 50, running: true, playClock: 5 });
  assert.equal(S.tickClock(del, 8), "delay");
  assert.equal(del.playClock, 0);
  assert.equal(del.clock, 145);

  // Q1 expiry rolls cleanly to Q2 15:00 with clock stopped and 25-s play clock (Rule 4-2-3).
  const q1 = S.newSeries({ quarter: 1, clock: 6, los: 40, running: true, playClock: 30 });
  assert.equal(S.tickClock(q1, 10), "quarter");
  assert.deepEqual([q1.quarter, q1.clock, q1.running, q1.playClock, q1.twoMinute], [2, 900, false, 25, false]);
});

test("spike rules (Rule 8-2-1 Item 3): stops running clock, costs a down, 4th down turns over", () => {
  const s = S.newSeries({ quarter: 4, clock: 35, los: 65, running: false });
  assert.equal(S.canSpike(s), false, "cannot spike a stopped clock");
  S.applyPlay(s, { kind: "complete", yards: 8, t: 4 }, { playTime: 5 });
  assert.equal(s.clock, 30);
  assert.equal(S.canSpike(s), true);

  const sp = S.spike(s, { getSet: 10, playTime: 2 });
  assert.equal(sp.spike, true);
  assert.equal(s.clock, 18);
  assert.equal(s.running, false);
  assert.equal(s.clockStart, "snap");
  assert.equal(s.playClock, 40);
  assert.equal(s.down, 3);

  // 4th-down spike results in turnover on downs.
  const fourth = S.newSeries({ quarter: 4, clock: 25, los: 60, down: 4, togo: 4, running: true });
  S.spike(fourth);
  assert.equal(fourth.over.kind, "downs");

  // Running out of time while hurrying to spike ends the game before snap.
  const tooLate = S.newSeries({ quarter: 4, clock: 8, los: 70, down: 2, togo: 5, running: true });
  const lateSp = S.spike(tooLate, { getSet: 12 });
  assert.equal(lateSp.kind, "expired");
  assert.equal(tooLate.over.kind, "clock");
});

test("kneel & victory formation math (Rule 7-2-1)", () => {
  // 1st & 10, stopped clock, 0 opp TOs, after 2MW: <= 120 s (2:00) can be knelt out; 125 s cannot.
  const k1 = S.newSeries({ quarter: 4, clock: 118, los: 40, down: 1, oppTimeouts: 0 });
  assert.equal(S.canKneelOut(k1), true);
  const k2 = S.newSeries({ quarter: 4, clock: 125, los: 40, down: 1, oppTimeouts: 0, twoMinute: true });
  assert.equal(S.canKneelOut(k2), false);

  // With 1 opponent timeout: 1:20 (80 s) can be knelt out; 1:30 (90 s) cannot.
  assert.equal(S.canKneelOut(S.newSeries({ quarter: 4, clock: 80, los: 40, down: 1, oppTimeouts: 1 })), true);
  assert.equal(S.canKneelOut(S.newSeries({ quarter: 4, clock: 90, los: 40, down: 1, oppTimeouts: 1 })), false);

  // With 3 opponent timeouts: cannot kneel out 0:40 on 1st down.
  assert.equal(S.canKneelOut(S.newSeries({ quarter: 4, clock: 40, los: 40, down: 1, oppTimeouts: 3 })), false);

  // Kneel loses 1 yard, keeps clock running, resets play clock to 40.
  const live = S.newSeries({ quarter: 4, clock: 50, los: 40, down: 1, oppTimeouts: 0 });
  S.kneel(live);
  assert.deepEqual([live.los, live.down, live.togo, live.clock, live.running, live.playClock], [39, 2, 11, 48, true, 40]);

  // Kneeling on 4th down at 0:02 expires the game on clock rather than turning over on downs.
  const last = S.newSeries({ quarter: 4, clock: 2, los: 40, down: 4, togo: 5 });
  S.kneel(last);
  assert.equal(last.over.kind, "clock");
  assert.equal(last.clock, 0);
});

test("delay of game, 10-second runoff, 30-second play clock, and successive delay (Rule 4-6, 4-7-1, 12-3-1-n)", () => {
  // Trailing after 2MW with clock running: -5 yd, 10-s runoff, 30-s play clock, starts on ready.
  const r = S.newSeries({ quarter: 4, clock: 45, los: 50, down: 2, togo: 6, us: 17, them: 20, running: true });
  const res = S.delayOfGame(r);
  assert.deepEqual(res, { yards: 5, successive: false, runoff: 10, timeoutUsed: false, declined: false, expired: false });
  assert.deepEqual([r.los, r.down, r.togo, r.clock, r.playClock, r.running, r.clockStart], [45, 2, 11, 35, 30, true, "ready"]);

  // Offense can burn a timeout in lieu of the 10-second runoff (play clock 25, starts on snap).
  const to = S.newSeries({ quarter: 4, clock: 45, los: 50, down: 2, togo: 6, us: 17, them: 20, timeouts: 1, running: true });
  const resTo = S.delayOfGame(to, { useTimeout: true });
  assert.equal(resTo.timeoutUsed, true);
  assert.equal(resTo.runoff, 0);
  assert.deepEqual([to.clock, to.timeouts, to.playClock, to.running, to.clockStart], [45, 0, 25, false, "snap"]);

  // <= 10 s remaining on runoff ends the half/game (Rule 4-7-1).
  const end = S.newSeries({ quarter: 4, clock: 8, los: 70, us: 17, them: 20, timeouts: 0, running: true });
  const resEnd = S.delayOfGame(end);
  assert.equal(resEnd.expired, true);
  assert.equal(end.clock, 0);
  assert.equal(end.over.kind, "clock");

  // When offense leads, defense declines the 10-second runoff by default: clock stops until snap (25 s).
  const lead = S.newSeries({ quarter: 4, clock: 50, los: 50, us: 24, them: 20, running: true });
  const resLead = S.delayOfGame(lead);
  assert.equal(resLead.declined, true);
  assert.equal(resLead.runoff, 0);
  assert.deepEqual([lead.clock, lead.playClock, lead.running, lead.clockStart], [50, 25, false, "snap"]);

  // Stopped clock inside 2:00: no 10-second runoff, just -5 yd and 25-s play clock.
  const stopped = S.newSeries({ quarter: 4, clock: 30, los: 8, us: 17, them: 20, running: false });
  const resStopped = S.delayOfGame(stopped);
  assert.equal(resStopped.runoff, 0);
  assert.equal(resStopped.yards, 4, "half the distance to the goal from own 8");
  assert.deepEqual([stopped.los, stopped.clock, stopped.playClock], [4, 30, 25]);

  // Half-distance delay of game at OWN 1 moves 0 yd and never inflates togo (Broken #6).
  const own1 = S.newSeries({ quarter: 4, clock: 100, los: 1, down: 1, togo: 10, running: false });
  const resOwn1 = S.delayOfGame(own1);
  assert.equal(resOwn1.yards, 0, "half-distance from own 1 cannot cross the goal line");
  assert.deepEqual([own1.los, own1.down, own1.togo], [1, 1, 10]);

  // Turnover on downs keeps series.down at 4 (never 5) (Broken #5).
  const tod = S.newSeries({ quarter: 4, clock: 90, los: 55, down: 4, togo: 6, running: false });
  S.applyPlay(tod, { kind: "incomplete", yards: 0, t: 3 });
  assert.equal(tod.over.kind, "downs");
  assert.equal(tod.down, 4, "turnover on downs stays at 4th down");

  // Two successive delay-of-game penalties while time is in: 15-yd unsportsmanlike & clock on snap (Rule 12-3-1-n).
  const suc = S.newSeries({ quarter: 3, clock: 400, los: 50, running: true });
  const d1 = S.delayOfGame(suc);
  assert.equal(d1.yards, 5);
  assert.equal(suc.running, true);
  const d2 = S.delayOfGame(suc);
  assert.equal(d2.successive, true);
  assert.equal(d2.yards, 15);
  assert.equal(suc.running, false);
  assert.equal(suc.clockStart, "snap");

  // Two successive delays after 2MW while time is in: 15-yd + 10-s runoff, clock starts on snap (Rule 4-7-1 + 4-3-2-e-4).
  const sucLate = S.newSeries({ quarter: 4, clock: 60, los: 50, us: 17, them: 20, running: true, twoMinute: true });
  S.delayOfGame(sucLate);
  assert.equal(sucLate.clock, 50);
  const d2Late = S.delayOfGame(sucLate);
  assert.equal(d2Late.successive, true);
  assert.equal(d2Late.yards, 15);
  assert.equal(d2Late.runoff, 10);
  assert.equal(sucLate.clock, 40);
  assert.equal(sucLate.running, false);
  assert.equal(sucLate.clockStart, "snap");
});

test("opt-in Try (PAT vs 2-point snap) and Rule 4-8-2-c untimed Try at Q4 0:00", () => {
  // Down 8 with time left: TD adds +6 and opens pendingTry; live 2-yard snap converts for +2.
  const s = S.newSeries({ quarter: 4, clock: 20, los: 92, us: 16, them: 24, tryChoice: true });
  S.applyPlay(s, { kind: "complete", yards: 8, td: true, t: 4 });
  assert.equal(s.us, 22);
  assert.equal(s.over, null);
  assert.ok(s.pendingTry);
  const res = S.applyTry(s, "two", null, { kind: "complete", yards: 2, td: true, t: 3 });
  assert.equal(res.good, true);
  assert.equal(s.us, 24);
  assert.equal(s.over.kind, "td");
  assert.equal(s.over.points, 8);

  // Rule 4-8-2-c: TD at Q4 0:00 when already ahead skips the Try (Minneapolis Miracle rule).
  const walkoff = S.newSeries({ quarter: 4, clock: 4, los: 92, us: 19, them: 24, tryChoice: true });
  S.applyPlay(walkoff, { kind: "complete", yards: 8, td: true, t: 4 }, { playTime: 5 });
  assert.equal(walkoff.clock, 0);
  assert.equal(walkoff.us, 25);
  assert.equal(walkoff.pendingTry, null, "no Try required when already ahead at 0:00");
  assert.equal(walkoff.over.kind, "td");

  // Rule 4-8-2-c: TD at Q4 0:00 when down 7 (now down 1) DOES require untimed Try!
  const untimed = S.newSeries({ quarter: 4, clock: 4, los: 92, us: 17, them: 24, tryChoice: true });
  S.applyPlay(untimed, { kind: "complete", yards: 8, td: true, t: 4 }, { playTime: 5 });
  assert.equal(untimed.clock, 0);
  assert.equal(untimed.us, 23);
  assert.deepEqual(untimed.pendingTry, { atClock: 0, untimed: true });
  S.applyTry(untimed, "two", null, { kind: "complete", yards: 3, td: true, t: 3 });
  assert.equal(untimed.us, 25);
  assert.equal(untimed.over.kind, "td");
});

test("defensive timeout AI holds before two-minute warning and burns timeouts late when trailing", () => {
  // 2:20 left (140 s), 2MW not yet called: defense waits for the free 2MW stoppage.
  const hold = S.newSeries({ quarter: 4, clock: 140, los: 30, down: 2, us: 24, them: 20, oppTimeouts: 3, running: true });
  assert.equal(Sit.shouldDefenseCallTimeout(hold), false);

  // 1:45 left (105 s), after 2MW, offense ahead: defense burns a timeout.
  const burn = S.newSeries({ quarter: 4, clock: 105, los: 30, down: 2, us: 24, them: 20, oppTimeouts: 3, running: true });
  assert.equal(Sit.maybeDefenseTimeout(burn), true);
  assert.equal(burn.oppTimeouts, 2);
  assert.equal(burn.running, false);
  assert.equal(burn.playClock, 25);

  // Offense trailing in Q4: defense does NOT burn timeouts to help them!
  const trailing = S.newSeries({ quarter: 4, clock: 60, los: 50, down: 2, us: 17, them: 24, oppTimeouts: 3, running: true });
  assert.equal(Sit.shouldDefenseCallTimeout(trailing), false);
});

test("multi-possession comeback: score -> kickoff -> opponent drive with our defensive timeouts -> ball back -> final whistle", () => {
  const sit = Sit.getSituation("2023-mnf-titans-down-14-dolphins");
  assert.ok(sit);
  const game = Sit.startSituation(sit);
  const rng = createRng(77);

  // Possession 1: drive 75 yards for a quick TD + 2-pt (now 21-27, ~4:21 left, 3 TOs).
  S.applyPlay(game.series, { kind: "complete", yards: 35, oob: true, t: 5 }, { playTime: 6 });
  S.applyPlay(game.series, { kind: "complete", yards: 40, td: true, t: 6 }, { playTime: 7 });
  S.applyTry(game.series, "two", null, { kind: "complete", yards: 2, td: true, t: 3 });
  assert.equal(game.series.us, 21);
  assert.equal(game.series.them, 27);
  // Still mid-game — evaluateSituation returns null until final whistle!
  assert.equal(Sit.evaluateSituation(game), null);

  // Advance between possessions: kickoff -> opponent drive -> ball back to us!
  const step1 = Sit.advancePossession(game, rng);
  assert.ok(step1.kind === "nextPossession" || step1.kind === "final");
  assert.ok(step1.kickoff && step1.opponentDrive);
  assert.equal(game.drives.length, 2);
  assert.equal(game.drives[0].side, "us");
  assert.equal(game.drives[1].side, "them");

  // Play possessions continuously to Q4 0:00 across multiple seeds to guarantee clean termination & final-whistle grading.
  for (let seed = 1; seed <= 12; seed++) {
    const g = Sit.startSituation(sit);
    const d = createRng(seed);
    let turns = 0;
    while (!g.over && turns++ < 20) {
      if (g.possession === 1) {
        S.applyPlay(g.series, { kind: "complete", yards: 75, td: true, t: 6 }, { playTime: 8 });
        if (g.series.pendingTry) S.applyTry(g.series, "pat", d);
      } else {
        S.applyPlay(g.series, { kind: "complete", yards: 100 - g.series.los, td: true, t: 6 }, { playTime: Math.min(g.series.clock, 12) });
        if (g.series.pendingTry) S.applyTry(g.series, "pat", d);
      }
      Sit.advancePossession(g, d, { onside: seed % 4 === 0 });
    }
    assert.ok(g.over, `seed ${seed} reached final whistle`);
    assert.equal(g.quarter, 4);
    assert.equal(g.clock, 0);
    assert.equal(g.series, null);
    assert.ok(["win", "tie", "loss"].includes(g.over.status));
    assert.equal(g.over.achieved, g.over.us >= g.over.them);
  }
});

test("onside kick recovery returns possession immediately at own 45 with 0 s elapsed (Rule 4-3-1-b, 6-1-6)", () => {
  const sit = Sit.getSituation("2023-mnf-titans-down-14-dolphins");
  let sawRecovery = false;
  let sawFail = false;
  for (let seed = 1; seed <= 120 && (!sawRecovery || !sawFail); seed++) {
    const g = Sit.startSituation(sit);
    S.applyPlay(g.series, { kind: "complete", yards: 75, td: true, t: 5 }, { playTime: 7 });
    S.applyTry(g.series, "pat", createRng(1));
    const clockBefore = g.series.clock;
    const step = Sit.advancePossession(g, createRng(seed), { onside: true });
    if (step.kind === "onsideRecovered") {
      sawRecovery = true;
      assert.equal(step.kickoff.recovered, true);
      assert.equal(g.series.los, 45);
      assert.equal(g.series.clock, clockBefore, "Rule 4-3-1(b): clock does not start on kicking-team recovery");
      assert.equal(g.possession, 2);
      assert.equal(g.drives.length, 1, "skipped opponent possession on recovery");
    } else if (step.kickoff && step.kickoff.kind === "onside" && !step.kickoff.recovered) {
      sawFail = true;
      assert.equal(step.kickoff.spot, 55, "opponent starts at our 45 on failed onside");
    }
  }
  assert.ok(sawRecovery && sawFail, "both onside recovery and failure paths exercised");

  // 2026 Rule 6-1-6: declared onside kick is legal at any time regardless of score.
  const ahead = S.newSeries({ quarter: 4, clock: 180, los: 95, us: 24, them: 17 });
  S.applyPlay(ahead, { kind: "complete", yards: 5, td: true, t: 4 });
  assert.equal(Sit.availableClockActions(ahead).canOnside, true, "Rule 6-1-6 allows declared onside kick while leading");
});

test("catalog holds all 30 verified real NFL situations (10 two-minute, 10 run-out, 10 comeback) and each plays cleanly to final whistle", () => {
  assert.equal(Sit.SITUATIONS.length, 30);
  assert.equal(Sit.listSituations("two-minute").length, 10);
  assert.equal(Sit.listSituations("run-out").length, 10);
  assert.equal(Sit.listSituations("comeback").length, 10);
  const ids = new Set(Sit.SITUATIONS.map((s) => s.id));
  assert.equal(ids.size, 30, "unique ids");

  for (const sit of Sit.SITUATIONS) {
    const g = Sit.startSituation(sit);
    assert.ok(g.series && g.series.los >= 1 && g.series.los <= 99, sit.id);
    assert.ok(g.series.clock > 0 && g.series.clock <= 900, sit.id);
    assert.ok(g.series.timeouts >= 0 && g.series.timeouts <= 3, sit.id);
    assert.ok(g.series.oppTimeouts >= 0 && g.series.oppTimeouts <= 3, sit.id);
    // Run to final whistle with deterministic dice to prove every situation terminates cleanly.
    const d = createRng(sit.id);
    let turns = 0;
    while (!g.over && turns++ < 30) {
      // Simulate turning over on downs or kicking/running clock until possession ends.
      let plays = 0;
      while (g.series && !g.series.over && !g.series.pendingTry && plays++ < 20) {
        if (g.series.running) S.runoff(g.series, "normal");
        if (g.series.over) break;
        S.applyPlay(g.series, { kind: "incomplete", yards: 0, t: 4 }, { playTime: 5 });
      }
      if (g.series && g.series.pendingTry) S.applyTry(g.series, "pat", d);
      Sit.advancePossession(g, d);
    }
    assert.ok(g.over, `${sit.id} reaches final whistle`);
    assert.equal(g.quarter, g.endQuarter, `${sit.id} ends in target quarter`);
    assert.equal(g.clock, 0, `${sit.id} ends at 0:00`);
  }

  // Q2 halftime drill target checks (Eagles FG target = 3 vs Packers TD target = 6).
  const eagles = Sit.getSituation("sb57-eagles-q2-halftime-fg");
  assert.equal(eagles.goal.kind, "score_half");
  assert.equal(eagles.goal.targetPoints, 3);
  assert.equal(eagles.goal.endQuarter, 2);

  const packers = Sit.getSituation("2016-wc-packers-q2-halftime-td");
  assert.equal(packers.goal.kind, "score_half");
  assert.equal(packers.goal.targetPoints, 6);
  assert.equal(packers.goal.endQuarter, 2);
});

test("halftime rollover resets timeouts and continues into Q3 for multi-half continuous games", () => {
  const halfGame = {
    id: "second-half-test",
    title: "Late Q2 Into Second Half",
    category: "game",
    start: { quarter: 2, clock: 10, us: 10, them: 14, timeouts: 0, oppTimeouts: 1, los: 40 },
    goal: { kind: "win", endQuarter: 4, tryChoice: false, singleDrive: false },
  };
  const g = Sit.startSituation(halfGame);
  S.applyPlay(g.series, { kind: "run", yards: 4, t: 10 }, { playTime: 12 });
  assert.equal(g.series.over.kind, "clock");
  assert.equal(g.series.quarter, 2);
  assert.equal(g.series.clock, 0);
  // Not over — endQuarter is 4, so Q2 0:00 rolls through halftime into Q3!
  assert.equal(Sit.evaluateSituation(g), null);
  const step = Sit.advancePossession(g, createRng(5));
  assert.equal(step.halftime, true);
  assert.ok(g.quarter >= 3);
  assert.ok(g.series || g.over);
});

test("opponent drive recaps keep grammar clean, avoid duplicate points, distinguish plays-then-kneel, and record failed onside kicks", () => {
  const sit = Sit.getSituation("2023-mnf-titans-down-14-dolphins");
  let sawOnsideFail = false;
  for (let seed = 1; seed <= 80; seed++) {
    const g = Sit.startSituation(sit);
    const rng = createRng(seed);
    S.applyPlay(g.series, { kind: "complete", yards: 75, td: true, t: 5 }, { playTime: 7 });
    S.applyTry(g.series, "pat", rng);
    const step = Sit.advancePossession(g, rng, { onside: true });
    if (step.kickoff && step.kickoff.kind === "onside" && !step.kickoff.recovered) {
      sawOnsideFail = true;
      assert.equal(g.drives[0].kickoff, step.kickoff, "failed onside kick attached to our scoring drive");
      assert.ok(step.prevOver && step.prevOver.kind === "td", "advancePossession attaches prevOver");
    }
    if (step.opponentDrive) {
      const note = step.opponentDrive.note;
      assert.doesNotMatch(note, /\b1 of your timeout used\b/, "no singular '1 of your timeout used'");
      assert.doesNotMatch(note, /\(\+\d+\)\.?$/, "opponent drive note omits duplicate trailing (+pts)");
      if (step.opponentDrive.outcome === "clock" && g.them < g.us) {
        assert.doesNotMatch(note, /Opponent ran out the remaining/, "trailing opponent never described as running out the clock");
      }
    }
  }
  assert.ok(sawOnsideFail, "exercised failed onside kick path");
});

test("shared field-goal limit (MAX_FG_DIST = 68 yd): canFieldGoal and availableClockActions agree across all distances", () => {
  assert.equal(S.MAX_FG_DIST, 68);
  const at68 = S.newSeries({ quarter: 4, clock: 30, los: 49 });
  assert.equal(S.fieldGoal(at68).dist, 68);
  assert.equal(S.canFieldGoal(at68), true);
  assert.equal(Sit.availableClockActions(at68).fg, true);

  for (const los of [48, 45, 25, 1]) {
    const far = S.newSeries({ quarter: 4, clock: 30, los });
    assert.ok(S.fieldGoal(far).dist > S.MAX_FG_DIST, `los ${los} is beyond ${S.MAX_FG_DIST} yd`);
    assert.equal(S.canFieldGoal(far), false, `canFieldGoal false at los ${los}`);
    assert.equal(Sit.availableClockActions(far).fg, false, `availableClockActions.fg false at los ${los}`);
  }

  // Expired or over series never offers a field goal even inside range.
  const noClock = S.newSeries({ quarter: 4, clock: 0, los: 75 });
  assert.equal(S.canFieldGoal(noClock), false);
  assert.equal(Sit.availableClockActions(noClock).fg, false);
});

test("clockText rounds sub-second live clock up to 0:01 instead of 0:00", () => {
  assert.equal(S.clockText(0), "0:00");
  assert.equal(S.clockText(-0.2), "0:00");
  assert.equal(S.clockText(0.01), "0:01");
  assert.equal(S.clockText(0.45), "0:01");
  assert.equal(S.clockText(0.49), "0:01");
  assert.equal(S.clockText(1.0), "0:01");
  assert.equal(S.clockText(120 + 1e-12), "2:00");
  assert.equal(S.clockText(125), "2:05");
});

test("kickFieldGoal and punt enforce shared KICK_SET_TIME substitution runoff on a running clock", () => {
  assert.equal(S.KICK_SET_TIME, S.TEMPO_CLOCK.hurry.runoff);

  // 0:06 running, 0 timeouts -> clock expires BEFORE FG unit gets set (no kick!).
  const expFg = S.newSeries({ quarter: 4, clock: 6, timeouts: 0, los: 72 });
  expFg.running = true;
  const fgRes = S.kickFieldGoal(expFg, createRng(1), { getSet: S.KICK_SET_TIME });
  assert.equal(fgRes, null, "expired pre-kick returns null instead of kicking");
  assert.equal(expFg.over.kind, "clock", "clock expires before kick");
  assert.equal(expFg.points, 0, "no FG points awarded after expiration");

  // 0:06 running -> punt also expires before punt team gets set.
  const expPunt = S.newSeries({ quarter: 4, clock: 6, timeouts: 0, down: 4, los: 40 });
  expPunt.running = true;
  const puntRes = S.punt(expPunt, createRng(1), { getSet: S.KICK_SET_TIME });
  assert.equal(puntRes, null);
  assert.equal(expPunt.over.kind, "clock");

  // 2:05 running before 2MW -> stops at 2:00 without kicking, preserving down.
  const twoMinFg = S.newSeries({ quarter: 4, clock: 125, timeouts: 1, down: 4, los: 72 });
  twoMinFg.running = true;
  twoMinFg.twoMinute = false;
  const twoMinRes = S.kickFieldGoal(twoMinFg, createRng(1), { getSet: S.KICK_SET_TIME });
  assert.equal(twoMinRes, null);
  assert.equal(twoMinFg.over, null, "2MW pauses drive without kicking");
  assert.equal(twoMinFg.clock, 120);
  assert.equal(twoMinFg.twoMinute, true);
  assert.equal(twoMinFg.running, false);
  assert.equal(twoMinFg.down, 4);

  // 0:06 stopped (e.g., after timeout) -> 0s setup, FG executes normally!
  const stoppedFg = S.newSeries({ quarter: 4, clock: 6, timeouts: 0, los: 72 });
  stoppedFg.running = false;
  const stoppedRes = S.kickFieldGoal(stoppedFg, createRng(1), { getSet: 0 });
  assert.equal(typeof stoppedRes, "boolean");
  assert.ok(stoppedFg.over.kind === "fg" || stoppedFg.over.kind === "fgMiss");

  // 0:20 running -> burns KICK_SET_TIME (13s) + PLAY_TIME.fg (5s) = 18s -> leaves 0:02!
  const enoughFg = S.newSeries({ quarter: 4, clock: 20, timeouts: 0, los: 72 });
  enoughFg.running = true;
  const enoughRes = S.kickFieldGoal(enoughFg, createRng(1), { getSet: S.KICK_SET_TIME });
  assert.equal(typeof enoughRes, "boolean");
  assert.equal(enoughFg.clock, 20 - S.KICK_SET_TIME - S.PLAY_TIME.fg);
});
