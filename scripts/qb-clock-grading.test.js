import test from "node:test";
import assert from "node:assert/strict";
import { KNOBS } from "../qb/js/sim/knobs.js";
import { FIELD_WIDTH } from "../qb/js/sim/field.js";
import * as S from "../qb/js/sim/series.js";
import { SITUATIONS, startSituation } from "../qb/js/sim/situations.js";
import { createGame, nextScenario, snapSetup } from "../qb/js/sim/game.js";
import { createSnap, command, step, readyToSnap, DT } from "../qb/js/sim/engine.js";
import { analyzeSnap } from "../qb/js/sim/oracle.js";
import { gradeSnap } from "../qb/js/sim/grading.js";
import { routeGetsOutOfBounds } from "../qb/js/sim/clock-grade.js";

// Build a clean, deterministic snap state with controlled oracle reads and
// route geometry so every clock-grading rule is verified without dice noise.
function makeSnap({
  los = 40,
  down = 1,
  togo = 10,
  reads = [],
  throwTo = null,
  result = { kind: "complete", yards: 10, td: false, t: 2.1 },
  pressure = "clean",
  throwaway = false,
  clockCtx = null,
  releaseT = null,
  sackT = null,
} = {}) {
  const byId = {};
  const offense = [];
  for (const r of reads) {
    const x = r.oob ? 4 : FIELD_WIDTH / 2;
    const p = {
      id: r.id,
      label: r.label || r.id.replace(/^o_/, ""),
      x,
      y: los,
      routeKey: r.route || (r.oob ? "out" : "dig"),
      route: {
        key: r.route || (r.oob ? "out" : "dig"),
        name: r.routeName || (r.oob ? "Out" : "Dig"),
        pts: [
          { x, y: los + Math.max(2, r.air ?? 8) * 0.5 },
          { x, y: los + Math.max(2, r.air ?? 8) },
        ],
      },
    };
    byId[r.id] = p;
    offense.push(p);
  }
  const sorted = [...reads].sort((a, b) => b.value - a.value);
  const an = {
    bestId: sorted[0] ? sorted[0].id : null,
    reads: sorted.map((r) => ({
      id: r.id,
      route: r.route || (r.oob ? "out" : "dig"),
      idealT: r.idealT ?? 1.8,
      value: r.value,
      comp: r.comp ?? 0.72,
      succ: r.succ ?? 0.65,
      conv: r.conv ?? (r.air >= togo ? r.comp ?? 0.72 : 0.15),
      int: r.int ?? 0.03,
      ypa: r.ypa ?? (r.air ?? 8) * (r.comp ?? 0.72),
      air: r.air ?? 8,
      window: r.window ?? 1.2,
      depth: r.air ?? 8,
      oob: r.oob,
    })),
    calls: null,
  };
  const tgt = throwTo ? an.reads.find((r) => r.id === throwTo) : null;
  const t = releaseT ?? (tgt ? tgt.idealT : 1.8);
  const snap = reads.map((r) => ({ id: r.id, open: r.comp ?? 0.7, t }));
  const throwInfo =
    result.kind === "sack" || result.kind === "delay"
      ? null
      : {
          targetId: throwaway ? null : throwTo,
          t,
          commandT: t,
          pressure,
          hit: false,
          throwaway,
          beatDelta: 0,
          readSnapshot: snap,
        };
  const finalResult = result.kind === "sack" ? { ...result, t: sackT ?? 3.6 } : result;
  return {
    los,
    down,
    togo,
    dir: 1,
    knobs: { ...KNOBS },
    setup: { scramble: false },
    drop: { rpo: false, run: false, option: false, boot: false, shovel: false },
    coverageKey: "cover3",
    concept: "slantFlat",
    conceptKey: "slantFlat",
    formationKey: "gunTrips",
    beats: [1.4, 1.8, 2.3],
    lastBeat: 2.3,
    byId,
    offense,
    defense: [],
    analysis: an,
    best: null,
    pressure: { level: pressure },
    throwInfo,
    throwQueue: null,
    result: finalResult,
    ball: tgt ? { aim: { x: tgt.oob ? 4 : FIELD_WIDTH / 2, y: los + tgt.air }, error: null } : null,
    catchPoint: tgt ? { x: tgt.oob ? 4 : FIELD_WIDTH / 2, y: los + tgt.air } : null,
    catchInfo: null,
    clockCtx,
    hotFree: false,
    hotId: null,
    protection: { free: [] },
    maxProtect: false,
    killed: false,
    audibled: false,
    hotRoutes: {},
    keptIn: {},
  };
}

function ctxFor(seriesOpts, goal = { kind: "win", endQuarter: 4 }) {
  return { series: S.newSeries(seriesOpts), goal };
}

test("clock grading uses series.js constants and obeys all three invariants across 10 canonical spots", () => {
  // Spot 1 & 2: Hurry 0:08, 0 TO, need TD from opp 25 — in-bounds slant short
  // of the end zone kills the clock (-1.0), and grades identically whether
  // caught or dropped (never the result).
  const hurry8 = ctxFor({ quarter: 4, clock: 8, los: 75, down: 1, togo: 10, us: 16, them: 23, timeouts: 0, oppTimeouts: 2, twoMinute: true });
  const hurry8Reads = [
    { id: "o_X", label: "X", route: "slant", routeName: "Slant", air: 9, oob: false, value: 0.85, comp: 0.78, idealT: 1.5 },
    { id: "o_Z", label: "Z", route: "corner", routeName: "Corner", air: 16, oob: true, value: 0.72, comp: 0.68, idealT: 2.0 },
  ];
  const spot1Caught = gradeSnap(makeSnap({ los: 75, reads: hurry8Reads, throwTo: "o_X", result: { kind: "complete", yards: 9, td: false, t: 1.5 }, clockCtx: hurry8 }));
  const spot2Dropped = gradeSnap(makeSnap({ los: 75, reads: hurry8Reads, throwTo: "o_X", result: { kind: "incomplete", why: "dropped", yards: 0, td: false, t: 1.5 }, clockCtx: hurry8 }));
  assert.equal(spot1Caught.play, -1);
  assert.equal(spot2Dropped.play, -1, "clock-killing read grades identically when dropped vs caught");
  assert.match(spot1Caught.why, /no time for another snap/i);
  // Meanwhile taking the sideline corner is the right read (+1.0).
  const spot1Corner = gradeSnap(makeSnap({ los: 75, reads: hurry8Reads, throwTo: "o_Z", result: { kind: "complete", yards: 16, td: false, t: 2.0 }, clockCtx: hurry8 }));
  assert.ok(spot1Corner.play > 0, `sideline corner is positive (${spot1Corner.play})`);

  // Spot 3 (IN-BOUNDS RIGHT READ #1): Hurry 1:18, 0 TO, need FG from own 25 —
  // taking the middle dig (+16 yd) with 0 TO fits easily in series.js math,
  // so it is NOT penalized and grades as the right read!
  const hurry78 = ctxFor({ quarter: 4, clock: 78, los: 25, down: 1, togo: 10, us: 17, them: 17, timeouts: 0, oppTimeouts: 0, twoMinute: true }, { kind: "win", endQuarter: 4 });
  const hurry78Reads = [
    { id: "o_Y", label: "Y", route: "dig", routeName: "Dig", air: 16, oob: false, value: 0.88, comp: 0.78, idealT: 1.9 },
    { id: "o_Z", label: "Z", route: "quickOut", routeName: "Quick Out", air: 7, oob: true, value: 0.55, comp: 0.72, idealT: 1.4 },
  ];
  const spot3 = gradeSnap(makeSnap({ los: 25, reads: hurry78Reads, throwTo: "o_Y", result: { kind: "complete", yards: 16, td: false, t: 1.9 }, clockCtx: hurry78 }));
  assert.ok(spot3.play >= 0.5, `in-bounds dig at 1:18 w/ 0 TO is right read (${spot3.play})`);
  assert.equal(spot3.checks.decision, "right");

  // Spot 4 (IN-BOUNDS RIGHT READ #2): Hurry 0:12, 1 TO, need FG from opp 45 —
  // middle seam to opp 30 + timeout leaves 0:07 for walk-off FG (13 Seconds!).
  const hurry12TO = ctxFor({ quarter: 4, clock: 12, los: 55, down: 1, togo: 10, us: 33, them: 36, timeouts: 1, oppTimeouts: 1, twoMinute: true }, { kind: "tie_or_win", endQuarter: 4 });
  const hurry12Reads = [
    { id: "o_Y", label: "Y", route: "seam", routeName: "Seam", air: 15, oob: false, value: 0.9, comp: 0.8, idealT: 1.7 },
    { id: "o_Z", label: "Z", route: "out", routeName: "Out", air: 8, oob: true, value: 0.6, comp: 0.7, idealT: 1.6 },
  ];
  const spot4 = gradeSnap(makeSnap({ los: 55, reads: hurry12Reads, throwTo: "o_Y", result: { kind: "complete", yards: 15, td: false, t: 1.7 }, clockCtx: hurry12TO }));
  assert.ok(spot4.play >= 0.5, `in-bounds seam at 0:12 w/ 1 TO is right read (${spot4.play})`);
  assert.equal(spot4.checks.decision, "right");

  // Spot 5 (Pre-2MW free stop): Hurry 2:04, 0 TO, need TD from own 35 —
  // a 5-s play crosses 2:00 so the two-minute warning stops the clock for free.
  const hurry204 = ctxFor({ quarter: 4, clock: 124, los: 35, down: 1, togo: 10, us: 14, them: 21, timeouts: 0, oppTimeouts: 2, twoMinute: false });
  const hurry204Reads = [
    { id: "o_X", label: "X", route: "post", routeName: "Post", air: 18, oob: false, value: 0.86, comp: 0.76, idealT: 2.0 },
    { id: "o_Z", label: "Z", route: "out", routeName: "Out", air: 8, oob: true, value: 0.58, comp: 0.72, idealT: 1.6 },
  ];
  const spot5 = gradeSnap(makeSnap({ los: 35, reads: hurry204Reads, throwTo: "o_X", result: { kind: "complete", yards: 18, td: false, t: 2.0 }, clockCtx: hurry204 }));
  assert.ok(spot5.play >= 0.5, `in-bounds post crossing 2MW is right read (${spot5.play})`);
  assert.equal(spot5.checks.decision, "right");

  // Spot 6: Hurry 0:26, 0 TO, need TD from own 30 — short in-bounds checkdown
  // burns clock you don't have when a sound sideline out of comparable worth is open.
  const hurry26 = ctxFor({ quarter: 4, clock: 26, los: 30, down: 1, togo: 10, us: 17, them: 24, timeouts: 0, oppTimeouts: 2, twoMinute: true });
  const hurry26Reads = [
    { id: "o_RB", label: "RB", route: "checkdown", routeName: "Checkdown", air: 4, oob: false, value: 0.68, comp: 0.82, idealT: 1.5 },
    { id: "o_Z", label: "Z", route: "out", routeName: "Out", air: 14, oob: true, value: 0.62, comp: 0.72, idealT: 1.8 },
  ];
  const spot6 = gradeSnap(makeSnap({ los: 30, reads: hurry26Reads, throwTo: "o_RB", result: { kind: "complete", yards: 4, td: false, t: 1.5 }, clockCtx: hurry26 }));
  assert.equal(spot6.play, -0.5);
  assert.match(spot6.why, /burns clock you don't have/i);

  // Spot 7: Run-out 1:50, def 1 TO, up 4, 3rd & 5 at opp 42 — high-odds
  // in-bounds slant that ices the game is RIGHT even when DROPPED!
  const runOut150 = ctxFor({ quarter: 4, clock: 110, los: 58, down: 3, togo: 5, us: 24, them: 20, timeouts: 1, oppTimeouts: 1, twoMinute: true }, { kind: "hold_lead", endQuarter: 4 });
  const runOutReads = [
    { id: "o_X", label: "X", route: "slant", routeName: "Slant", air: 7, oob: false, value: 0.72, comp: 0.78, conv: 0.75, idealT: 1.4 },
    { id: "o_Z", label: "Z", route: "fade", routeName: "Fade", air: 22, oob: false, value: 0.88, comp: 0.38, conv: 0.38, idealT: 2.1 },
  ];
  const spot7Dropped = gradeSnap(makeSnap({ los: 58, down: 3, togo: 5, reads: runOutReads, throwTo: "o_X", result: { kind: "incomplete", why: "dropped", yards: 0, td: false, t: 1.4 }, clockCtx: runOut150 }));
  const spot7Caught = gradeSnap(makeSnap({ los: 58, down: 3, togo: 5, reads: runOutReads, throwTo: "o_X", result: { kind: "complete", yards: 7, td: false, t: 1.4 }, clockCtx: runOut150 }));
  assert.ok(spot7Dropped.play >= 0.5, `high-odds in-bounds slant dropped in run-out is still right (${spot7Dropped.play})`);
  assert.equal(spot7Dropped.play, spot7Caught.play, "run-out right read grades identically dropped vs caught");
  assert.equal(spot7Dropped.checks.decision, "right");

  // Spot 8: Run-out 1:50, def 1 TO, up 4, 2nd & 8 at opp 42 — low-odds fade
  // (38% comp = 62% clock-stop odds) is a MINUS even when CAUGHT!
  const runOut2nd = ctxFor({ quarter: 4, clock: 110, los: 58, down: 2, togo: 8, us: 24, them: 20, timeouts: 1, oppTimeouts: 1, twoMinute: true }, { kind: "hold_lead", endQuarter: 4 });
  const spot8Caught = gradeSnap(makeSnap({ los: 58, down: 2, togo: 8, reads: runOutReads, throwTo: "o_Z", result: { kind: "complete", yards: 22, td: false, t: 2.1 }, clockCtx: runOut2nd }));
  assert.ok(spot8Caught.play <= -0.5, `low-odds fade caught in run-out is still minus (${spot8Caught.play})`);
  assert.match(spot8Caught.why, /stops the clock/i);

  // Spot 9: Run-out 1:30, def 0 TO, up 4, 1st & 10 — throwaway from clean
  // pocket when kneels ice the game grades -1.0.
  const runOutKneel = ctxFor({ quarter: 4, clock: 90, los: 40, down: 1, togo: 10, us: 24, them: 20, timeouts: 1, oppTimeouts: 0, twoMinute: true }, { kind: "hold_lead", endQuarter: 4 });
  const spot9 = gradeSnap(makeSnap({ los: 40, reads: runOutReads, throwaway: true, pressure: "clean", result: { kind: "incomplete", why: "throwaway", yards: 0, td: false, t: 2.2 }, clockCtx: runOutKneel }));
  assert.equal(spot9.play, -1);
  assert.match(spot9.why, /kneels iced the game/i);

  // Spot 10: Hurry 0:10, 0 TO, need FG from opp 45 — holding the ball past
  // the answer for a sack kills the clock (-1.0).
  const hurry10 = ctxFor({ quarter: 4, clock: 10, los: 55, down: 2, togo: 10, us: 20, them: 23, timeouts: 0, oppTimeouts: 1, twoMinute: true });
  const spot10 = gradeSnap(makeSnap({ los: 55, down: 2, togo: 10, reads: hurry8Reads, result: { kind: "sack", yards: -7, td: false, t: 3.4 }, sackT: 3.4, clockCtx: hurry10 }));
  assert.equal(spot10.play, -1);
  assert.match(spot10.why, /no time for another snap/i);

  // Spot 11 (Broken #4): 4th down in hurry-up — throwaway gives the ball away
  // on downs (-1.0), never rewarded as "stops the clock for the next down", and
  // clock-killing advice on 4th down never recommends throwing it away.
  const hurry4th = ctxFor({ quarter: 4, clock: 22, los: 65, down: 4, togo: 8, us: 17, them: 24, timeouts: 0, oppTimeouts: 1, twoMinute: true });
  const spot11Away = gradeSnap(makeSnap({ los: 65, down: 4, togo: 8, reads: hurry8Reads, throwaway: true, pressure: "hot", result: { kind: "incomplete", why: "throwaway", yards: 0, td: false, t: 1.9 }, clockCtx: hurry4th }));
  assert.equal(spot11Away.play, -1, "4th-down hurry throwaway is turnover on downs (-1.0)");
  assert.match(spot11Away.why, /4th down/i);
  assert.doesNotMatch(spot11Away.why, /next down/i);

  const hurry4thKill = ctxFor({ quarter: 4, clock: 8, los: 75, down: 4, togo: 10, us: 16, them: 23, timeouts: 0, oppTimeouts: 1, twoMinute: true });
  const spot11Kill = gradeSnap(makeSnap({ los: 75, down: 4, togo: 10, reads: hurry8Reads, throwTo: "o_X", result: { kind: "complete", yards: 9, td: false, t: 1.5 }, clockCtx: hurry4thKill }));
  assert.equal(spot11Kill.play, -1);
  assert.doesNotMatch(spot11Kill.why, /throw it away/i, "4th-down clock advice never tells QB to throw it away");
});

test("Daily Five / normal snaps without clockCtx have zero drift", () => {
  const g = createGame("daily", KNOBS, { seedKey: "2026-04-17", playbook: "shanahan" });
  const sc = nextScenario(g);
  const setup = snapSetup(g, sc);
  const base = createSnap(setup);
  const an = analyzeSnap(setup);
  const best = an.reads[0];
  assert.ok(best, "Daily scenario has an oracle read");
  const s1 = {
    ...base,
    analysis: an,
    throwInfo: { targetId: best.id, t: best.idealT, commandT: best.idealT, pressure: "clean", hit: false, throwaway: false, beatDelta: 0, readSnapshot: [{ id: best.id, open: 0.85, t: best.idealT }] },
    result: { kind: "complete", yards: Math.max(4, Math.round(best.air)), td: false, t: best.idealT + 0.5 },
    ball: { aim: { x: FIELD_WIDTH / 2, y: base.los + best.air }, error: null },
  };
  const s2 = { ...s1, clockCtx: null };
  assert.deepEqual(gradeSnap(s1), gradeSnap(s2), "omitted vs null clockCtx is bit-identical");
});

test("clock notes across all 30 situations name timeouts only when (series.timeouts ?? 0) === 0", () => {
  const inBoundsReads = [
    { id: "o_X", label: "X", route: "slant", routeName: "Slant", air: 6, oob: false, value: 0.72, comp: 0.80, idealT: 1.5 },
    { id: "o_Z", label: "Z", route: "out", routeName: "Out", air: 12, oob: true, value: 0.65, comp: 0.74, idealT: 1.7 },
  ];
  let checked = 0;
  for (const raw of SITUATIONS) {
    const base = startSituation(raw);
    const goal = base.situation.goal;
    const timeoutsList = [...new Set([base.series.timeouts, 0, 1, 2])];
    for (const timeouts of timeoutsList) {
      const probes = [
        // Sack that expires the clock (1 s or 3 s left)
        {
          clock: 1,
          snap: { los: Math.min(75, base.series.los), down: Math.min(3, base.series.down), togo: base.series.togo, reads: inBoundsReads, result: { kind: "sack", yards: -7, td: false, t: 3.4 }, sackT: 3.4 },
        },
        // Sack with 8 s left (hurry noNextSnap when timeouts === 0, safe when timeouts > 0)
        {
          clock: 8,
          snap: { los: Math.min(75, base.series.los), down: Math.min(3, base.series.down), togo: base.series.togo, reads: inBoundsReads, result: { kind: "sack", yards: -7, td: false, t: 3.4 }, sackT: 3.4 },
        },
        // In-bounds completion short of goal at 6 s and 24 s
        {
          clock: 6,
          snap: { los: Math.min(70, base.series.los), down: Math.min(3, base.series.down), togo: 10, reads: inBoundsReads, throwTo: "o_X", result: { kind: "complete", yards: 6, td: false, t: 1.5 } },
        },
        {
          clock: 24,
          snap: { los: Math.min(70, base.series.los), down: Math.min(3, base.series.down), togo: 10, reads: inBoundsReads, throwTo: "o_X", result: { kind: "complete", yards: 6, td: false, t: 1.5 } },
        },
        // Clean-pocket throwaway (hits run-out branch when leading)
        {
          clock: Math.min(base.series.clock, 95),
          snap: { los: Math.min(60, base.series.los), down: Math.min(3, base.series.down), togo: 8, reads: inBoundsReads, throwaway: true, pressure: "clean", result: { kind: "incomplete", why: "throwaway", yards: 0, td: false, t: 2.1 } },
        },
      ];
      for (const p of probes) {
        const series = { ...base.series, timeouts, clock: p.clock, twoMinute: p.clock <= 120 };
        const grade = gradeSnap(makeSnap({ ...p.snap, clockCtx: { series, goal } }));
        checked++;
        const allText = [grade.why, ...(grade.notes || [])].join(" ");
        if (timeouts > 0) {
          assert.doesNotMatch(
            allText,
            /\btimeouts?\b/i,
            `${raw.id} (to=${timeouts}, clk=${p.clock}, kind=${p.snap.result.kind}) named timeouts while offense had ${timeouts} left: ${allText}`,
          );
        }
      }
    }
  }
  assert.ok(checked >= 500, `checked ${checked} situation clock snaps`);

  // Direct verification: sack running the clock out at 0:01 with 1 timeout left vs 0 timeouts left.
  const withTo = ctxFor({ quarter: 4, clock: 1, los: 55, down: 3, togo: 10, us: 33, them: 36, timeouts: 1, oppTimeouts: 3, twoMinute: true });
  const gWithTo = gradeSnap(makeSnap({ los: 55, down: 3, togo: 10, reads: inBoundsReads, result: { kind: "sack", yards: -7, td: false, t: 3.4 }, sackT: 3.4, clockCtx: withTo }));
  assert.equal(gWithTo.play, -1);
  assert.match(gWithTo.why, /ran the clock out with no time for another snap/i);
  assert.doesNotMatch(gWithTo.why, /\btimeouts?\b/i);

  const withoutTo = ctxFor({ quarter: 4, clock: 1, los: 55, down: 3, togo: 10, us: 33, them: 36, timeouts: 0, oppTimeouts: 3, twoMinute: true });
  const gWithoutTo = gradeSnap(makeSnap({ los: 55, down: 3, togo: 10, reads: inBoundsReads, result: { kind: "sack", yards: -7, td: false, t: 3.4 }, sackT: 3.4, clockCtx: withoutTo }));
  assert.equal(gWithoutTo.play, -1);
  assert.match(gWithoutTo.why, /with no timeouts left no time for another snap/i);
});

test("stopClock holds the sideline paint and steps out of bounds, while clock credit and notes follow the throw and finish", () => {
  const hurryQ4 = S.newSeries({ quarter: 4, clock: 12, los: 45, down: 2, togo: 8, us: 20, them: 23, timeouts: 0, oppTimeouts: 1, twoMinute: true });
  const runOutQ4 = S.newSeries({ quarter: 4, clock: 110, los: 58, down: 2, togo: 8, us: 24, them: 20, timeouts: 1, oppTimeouts: 1, twoMinute: true });
  const hurryQ2Early = S.newSeries({ quarter: 2, clock: 150, los: 35, down: 1, togo: 10, us: 10, them: 10, timeouts: 1, oppTimeouts: 2, twoMinute: false });
  assert.equal(S.needsClockStop(hurryQ4, { kind: "win", endQuarter: 4 }), true, "hurry in Q4 <= 5:00 needs clock stop");
  assert.equal(S.needsClockStop(runOutQ4, { kind: "hold_lead", endQuarter: 4 }), false, "run-out keeps receivers inside");
  assert.equal(S.needsClockStop(hurryQ2Early, { kind: "score_half", endQuarter: 2 }), false, "Q2 > 2:00 does not stop clock on OOB");

  // Compare a late open flat throw with stopClock=false vs stopClock=true.
  const baseSetup = { knobs: KNOBS, los: 45, ballX: FIELD_WIDTH / 2, dir: 1, down: 2, togo: 8, formation: "gunDoubles", concept: "stick", coverage: "cover3", auto: true };
  const snapFlat = (seed, stopClock) => {
    const s = createSnap({ ...baseSetup, seed, stopClock });
    let g = 0; while (!readyToSnap(s) && g++ < 600) step(s, DT);
    command(s, { type: "snap" });
    // No rush, so the ball can be held this long.
    s.rushers = [];
    return { s, flat: s.receivers.find((r) => r.routeKey === "flat") };
  };
  // Both balls go just after the normal flat has run out and turns back inside.
  const turnsBack = (seed) => {
    const { s, flat } = snapFlat(seed, false);
    while (s.phase === "live" && s.t < 8) {
      step(s, DT);
      if (flat.status === "settled" || (flat.route.sideline && flat.route.sideline.phase === "back")) return s.t + 0.3;
    }
    return null;
  };
  const runFlat = (seed, stopClock, at) => {
    const { s, flat } = snapFlat(seed, stopClock);
    let thrown = false;
    while (s.phase !== "dead" && s.t < 12) {
      if (!thrown && s.phase === "live" && s.t >= at - 1e-6) {
        // An open flat: the coverage is sent deep on the far side.
        const away = flat.x < FIELD_WIDTH / 2 ? 1 : -1;
        s.defense.filter((d) => !d.rush).forEach((d, k) => {
          d.x = FIELD_WIDTH / 2 + away * (8 + k * 2);
          d.y = s.los + 30;
          d.vx = d.vy = 0;
        });
        command(s, { type: "throw", id: flat.id, throwType: "bullet" });
        thrown = true;
      }
      step(s, DT);
    }
    return { s, flat };
  };

  let caught = 0;
  for (let seed = 1; seed <= 40 && caught < 3; seed++) {
    const at = turnsBack(seed);
    if (at === null) continue;
    const normal = runFlat(seed, false, at);
    if (normal.s.result.kind !== "complete") continue;
    const clockStop = runFlat(seed, true, at);
    if (clockStop.s.result.kind !== "complete") continue;
    caught++;
    assert.ok(normal.s.throwInfo.targetClock.workingBack || normal.s.throwInfo.targetClock.edge > 2.8, `seed ${seed}: normal flat works back inside (${JSON.stringify(normal.s.throwInfo.targetClock)})`);
    assert.ok(clockStop.s.throwInfo.targetClock.edge <= 1.8, `seed ${seed}: stopClock flat holds the paint (${clockStop.s.throwInfo.targetClock.edge.toFixed(2)} yd)`);
    assert.equal(clockStop.s.result.oob, true, `seed ${seed}: stopClock open flat steps out of bounds`);

    // routeGetsOutOfBounds follows what the receiver was doing at release:
    // settled/working back inside gets no OOB credit; at the paint gets OOB credit.
    assert.equal(routeGetsOutOfBounds(normal.s, { id: normal.flat.id, route: "flat", air: 3 }), false, `seed ${seed}: settled-inside receiver gets no OOB credit`);
    assert.equal(routeGetsOutOfBounds(clockStop.s, { id: clockStop.flat.id, route: "flat", air: 3 }), true, `seed ${seed}: receiver holding the paint gets OOB credit`);
  }
  assert.equal(caught, 3, `both flat throws were caught on ${caught} of 40 snaps`);

  // Decision grade stays on the decision, while a play tackled in bounds that
  // expires the clock with 0 TO never reads as a clean clock play.
  const hurry8 = ctxFor({ quarter: 4, clock: 8, los: 75, down: 1, togo: 10, us: 16, them: 23, timeouts: 0, oppTimeouts: 2, twoMinute: true });
  const reads = [
    { id: "o_Z", label: "Z", route: "corner", routeName: "Corner", air: 16, oob: true, value: 0.85, comp: 0.72, idealT: 2.0 },
    { id: "o_X", label: "X", route: "slant", routeName: "Slant", air: 9, oob: false, value: 0.65, comp: 0.75, idealT: 1.5 },
  ];
  const tackledInBounds = gradeSnap(makeSnap({ los: 75, reads, throwTo: "o_Z", result: { kind: "complete", yards: 16, td: false, oob: false, t: 2.0 }, clockCtx: hurry8 }));
  const steppedOut = gradeSnap(makeSnap({ los: 75, reads, throwTo: "o_Z", result: { kind: "complete", yards: 16, td: false, oob: true, t: 2.0 }, clockCtx: hurry8 }));
  assert.equal(tackledInBounds.play, steppedOut.play, "grade stays on the decision whether tackled in bounds or OOB");
  assert.ok(tackledInBounds.play > 0, "sideline decision grade stays positive");
  assert.match(tackledInBounds.why, /tackled in bounds.*clock runs out/i, "clock-expiring in-bounds tackle never reads as a clean clock play");
  assert.match(steppedOut.why, /out of bounds stops the clock/i, "OOB finish notes the clock stop");
});

test("on the last play no throw is faulted for the clock, the deepest credible shot leads, and a throwaway costs", () => {
  const reads = [
    { id: "o_RB", route: "checkdown", routeName: "Checkdown", air: 3, oob: false, value: 0.8, comp: 0.9 },
    { id: "o_X", route: "dig", routeName: "Dig", air: 15, oob: false, value: 0.6, comp: 0.7 },
    { id: "o_Z", route: "go", routeName: "Go", air: 35, oob: true, value: -0.4, comp: 0.1 },
  ];
  let n = 0;
  for (const clock of [0.5, 1, 2, 3, 4]) for (const timeouts of [0, 2]) for (const them of [23, 27]) {
    const clockCtx = ctxFor({ quarter: 4, clock, los: 40, down: 2, togo: 8, us: 20, them, timeouts, twoMinute: true });
    const at = { los: 40, down: 2, togo: 8, reads, clockCtx };
    const g = gradeSnap(makeSnap({ ...at, throwTo: "o_X", result: { kind: "complete", yards: 15, t: 4 } }));
    assert.equal(g.best.id, "o_X");
    assert.ok(g.play > 0, g.why);
    for (const r of reads) assert.doesNotMatch(gradeSnap(makeSnap({ ...at, throwTo: r.id, result: { kind: "incomplete", why: "dropped", yards: 0, t: 3 } })).why, /no time for another snap|Throw it away/);
    for (const pressure of ["clean", "hot"]) {
      const away = gradeSnap(makeSnap({ ...at, throwaway: true, pressure, result: { kind: "incomplete", why: "throwaway", yards: 0, t: 2 } }));
      assert.equal(away.play, -1);
      assert.match(away.why, /last play/);
      assert.doesNotMatch(`${away.why} ${away.notes.join(" ")}`, /next down|Smart throwaway/);
    }
    n++;
  }
  assert.equal(n, 20);
  // A read into the end zone leads over a more valuable one that falls short.
  const clockCtx = ctxFor({ quarter: 4, clock: 3, los: 88, down: 2, togo: 8, us: 20, them: 27, timeouts: 0, twoMinute: true });
  assert.equal(gradeSnap(makeSnap({ los: 88, down: 2, togo: 8, reads, clockCtx, throwTo: "o_X" })).best.id, "o_X");
});

test("on the last play with no credible read the card names no answer and the ceiling is 0", () => {
  for (const clock of [1, 2, 3, 4]) for (const weak of [{ comp: 0.2, int: 0 }, { comp: 0.1, int: 0.5 }]) {
    const clockCtx = ctxFor({ quarter: 4, clock, los: 70, down: 2, togo: 10, us: 16, them: 27, timeouts: 0, twoMinute: true });
    const reads = [
      { id: "o_Z", route: "go", routeName: "Go", air: 37, oob: false, value: 0.42, ...weak },
      { id: "o_H", route: "seam", routeName: "Seam", air: 31, oob: false, value: 0, comp: 0, int: 0 },
    ];
    const at = { los: 70, down: 2, togo: 10, reads, clockCtx };
    const scored = { kind: "complete", yards: 30, td: true, t: 4 };
    const lead = gradeSnap(makeSnap({ ...at, throwTo: "o_Z", result: scored }));
    const other = gradeSnap(makeSnap({ ...at, throwTo: "o_H", result: scored }));
    const away = gradeSnap(makeSnap({ ...at, throwaway: true, pressure: "hot", result: { kind: "incomplete", why: "throwaway", yards: 0, t: 2 } }));
    const sack = gradeSnap(makeSnap({ ...at, result: { kind: "sack", yards: -7 }, sackT: 4.5 }));
    for (const g of [lead, other, away, sack]) {
      assert.ok(g.best.none && g.best.id === "o_Z", g.why);
      assert.equal(g.best.under, "for the clock");
      assert.equal(g.ceiling, 0);
      assert.equal(g.answerWorth, 0);
      assert.deepEqual(g.everyThrow.map((r) => r.grade), ["L", "C"]);
      assert.doesNotMatch(`${g.why} ${g.release}`, /the answer|Right read/i);
    }
    assert.ok(lead.play < 0 && other.play < 0, `${lead.why} ${other.why}`);
    assert.match(other.release, /best of what was left was Z/);
    // A throwaway on the last play still costs.
    assert.equal(away.play, -1, away.why);
    assert.match(away.why, /last play/);
    assert.doesNotMatch(away.notes.join(" "), /Smart throwaway/);
    assert.equal(sack.play, -1, sack.why);
  }
});

test("with no clock answer the best of what was left grades 0 and is never named as its own better read", () => {
  for (const clock of [8, 10, 12, 14, 16]) for (const value of [0.05, 0.15, 0.2]) for (const comp of [0.2, 0.6, 1]) {
    const clockCtx = ctxFor({ quarter: 4, clock, los: 60, down: 1, togo: 10, us: 16, them: 23, timeouts: 0, twoMinute: true });
    const reads = [
      { id: "o_X", route: "dig", routeName: "Dig", air: 12, oob: false, value: 0.8, comp: 0.8 },
      { id: "o_H", route: "out", routeName: "Out", air: 11, oob: true, value, comp },
    ];
    for (const result of [{ kind: "complete", yards: 11, oob: true, t: 3 }, { kind: "incomplete", why: "dropped", yards: 0, t: 3 }]) {
      const g = gradeSnap(makeSnap({ los: 60, reads, clockCtx, throwTo: "o_H", result }));
      assert.ok(g.best.none && g.best.id === "o_H");
      assert.doesNotMatch(g.why, /H was the better read/);
      // The table calls no row the answer and marks the man the box names.
      assert.deepEqual(g.everyThrow.map((r) => [r.id, r.grade]), [["o_X", "C"], ["o_H", "L"]]);
      if (comp >= 0.5) {
        assert.equal(g.play, 0, g.why);
        assert.match(g.why, /H was the best of what was left/);
        assert.equal(g.gradedAsRead, null);
      } else assert.equal(g.play, -0.5);
    }
  }
});

test("steering: backward losses keep their charge under the clock and a busted call, and a steered throw is graded on the move", () => {
  const start = () => {
    const s = createSnap({ seed: 42, knobs: KNOBS, los: 60, ballX: 26.67, dir: 1, down: 1, togo: 10, coverage: "cover3", formation: "gunDoubles", concept: "verts", kill: "smash", auto: true, scramble: true });
    command(s, { type: "snap" });
    for (const d of s.defense) d.down = 99;
    return s;
  };
  const steer = (s, x, y) => command(s, { type: "move", x, y, manual: true });
  const until = (s, done) => { for (let i = 0; i < 900 && s.phase !== "dead" && !done(); i++) step(s); };
  const key = (s, rows) => ({ bestId: rows[0][0], clear: true, reads: rows.map(([id, value, air, oob, idealT = 1.5]) => ({ id, route: s.byId[id].route.key, idealT, value, comp: 0.8, succ: 0.7, conv: 0.6, int: 0.02, ypa: air * 0.8, air, depth: air, window: 1.2, oob, grade: "B" })) });
  const at = (clock, us = 16, them = 23) => ctxFor({ quarter: 4, clock, los: 60, down: 1, togo: 10, us, them, timeouts: 0, twoMinute: true });

  const ran = start();
  until(ran, () => ran.qbSet);
  steer(ran, 0, 1);
  until(ran, () => ran.qb.y > ran.los + 1);
  steer(ran, 0, -1);
  until(ran, () => ran.qb.y < ran.los - 5);
  assert.ok(command(ran, { type: "slide" }));
  const [x, z] = ran.reads.map((r) => r.id);
  const good = key(ran, [[x, 0.8, 12, false], [z, 0.5, 11, true]]);
  const stuck = key(ran, [[x, 0.8, 12, false], [z, 0.15, 11, true]]);
  const weak = key(ran, [[x, 0.1, 12, false]]);
  const busted = { huddleBust: x, busted: x, keyUnderCalls: true, calledKey: good };
  const cases = [
    {}, { analysis: good }, { analysis: good, ...busted }, { analysis: weak, ...busted },
    { analysis: good, clockCtx: at(3) }, { analysis: stuck, clockCtx: at(12) }, { analysis: good, clockCtx: at(90, 24, 20) },
    { analysis: good, clockCtx: at(3), ...busted },
  ];
  assert.equal(gradeSnap({ ...ran, analysis: stuck, clockCtx: at(12) }).best.under, "for the clock");
  const depth = ran.setPoint.y - ran.los;
  for (const c of cases) {
    const g = gradeSnap({ ...ran, ...c });
    assert.equal(g.play, -1, g.why);
    assert.match(g.why, /^Ran backward with the ball/);
    assert.ok(g.notes.includes("Once you're a runner, take the yards in front of you or go down."));
    for (const t of [1.7, 6]) {
      const sack = gradeSnap({ ...ran, ...c, steered: { ...ran.steered, retreated: 12 }, result: { kind: "sack", yards: depth - 12, t } });
      assert.equal(sack.play, -1.5, sack.why);
      assert.match(sack.why, /^Backed up 12 yards/);
      assert.ok(sack.notes.includes("Don't give ground: step up, get out or throw it away."));
    }
  }

  const moved = start();
  until(moved, () => moved.qbSet);
  steer(moved, 1, 0);
  until(moved, () => !!moved.scramble);
  assert.ok(moved.steered && moved.scramble);
  assert.ok(command(moved, { type: "throw", id: x, throwType: "bullet" }));
  until(moved, () => false);
  const field = (openId) => ({ ...moved.throwInfo, readSnapshot: moved.throwInfo.readSnapshot.map((r) => ({ ...r, open: r.id === openId ? 1.2 : 0.1 })) });
  const result = { kind: "complete", yards: 3, t: moved.result.t };
  const onTime = key(moved, [[x, 0.8, 12, false, moved.scramble.t0], [z, 0.5, 11, true, moved.scramble.t0]]);
  const right = gradeSnap({ ...moved, hotId: null, analysis: onTime, result, throwInfo: field(x) });
  assert.equal(right.checks.decision, "right");
  assert.ok(right.play >= 0, right.why);
  const wrong = gradeSnap({ ...moved, hotId: null, analysis: onTime, result, throwInfo: field(z) });
  assert.equal(wrong.play, -0.5, wrong.why);
  assert.equal(wrong.why, `${moved.byId[z].label} was the open man then.`);
});
