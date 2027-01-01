// Headless tests for Playbook Designer M1: PlaySpec v1 schema/mirror, live NFL
// legality checker (Strict NFL 5-yd flags vs Sandbox No Flags), custom waypoint
// routes, full Sandbox simulation across all 14 NFL coverages, and QB1 invariance.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { COVERAGES } from "../qb/js/sim/defense.js";
import { createPlayer, integrate } from "../playbook/js/sim/classic-players.js";
import { SIM_ID } from "../qb/js/app/sim-id.js";
import { simId } from "./qb-sim/build-first-snaps.mjs";

import {
  SCHEMA_VERSION,
  starterPlays,
  createBlankPlay,
  clonePlay,
  defaultReads,
  mirrorPlay,
  serializePlay,
  parsePlay,
} from "../playbook/js/sim/schema.js";
import { checkPlayLegality } from "../playbook/js/sim/nfl-rules.js";
import { ROUTE_STAMPS, classifyCustomRoute, compileCustomRoute, stepCustomRoute } from "../playbook/js/sim/custom-routes.js";
import { createSandboxPlay, stepSandboxPlay, runSandboxPlay } from "../playbook/js/sim/runner.js";
import { matchPlayType, setReads, tidyReads } from "../playbook/js/app/assign.js";
import { slideLine } from "../playbook/js/app/inspector.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLAYBOOK_SIM_DIR = path.join(ROOT, "playbook", "js", "sim");

const APPROXIMATED = [
  "acos", "acosh", "asin", "asinh", "atan", "atanh", "atan2", "cbrt",
  "cos", "cosh", "exp", "expm1", "hypot", "log", "log1p", "log10",
  "log2", "pow", "sin", "sinh", "tan", "tanh", "random",
];
async function withoutEngineMath(fn) {
  const real = Object.fromEntries(APPROXIMATED.map((n) => [n, Math[n]]));
  for (const n of APPROXIMATED) {
    Math[n] = () => {
      throw new Error(`engine Math.${n} called inside playbook/js/sim`);
    };
  }
  try {
    return await fn();
  } finally {
    Object.assign(Math, real);
  }
}

test("PlaySpec v1: starter kit & blank play round-trip JSON and double-mirror back identically", () => {
  const plays = [...starterPlays(), createBlankPlay({ name: "Blank Canvas" })];
  assert.ok(plays.length >= 7);

  for (const p of plays) {
    assert.equal(p.schemaVersion, SCHEMA_VERSION);
    assert.equal(p.players.length, 11, `${p.name}: 11 offensive players`);

    const json = serializePlay(p);
    const parsed = parsePlay(json);
    assert.deepStrictEqual(parsed, p, `${p.name}: JSON round-trip matches`);

    const mirrored = mirrorPlay(p);
    const unmirrored = mirrorPlay(mirrored);
    assert.deepStrictEqual(
      unmirrored.players.map((x) => x.align),
      p.players.map((x) => x.align),
      `${p.name}: double-mirror alignments match`
    );
    assert.equal(mirrored.protection.slide, -p.protection.slide, `${p.name}: slide flipped`);
  }
});

test("NFL rule legality checker: all 6 starter plays are NFL-legal", () => {
  for (const play of starterPlays()) {
    const leg = checkPlayLegality(play);
    assert.equal(leg.legal, true, `${play.name} should be legal, got errors: ${JSON.stringify(leg.errors)}`);
    assert.equal(leg.errors.length, 0);
  }
});

test("NFL rule legality checker: catches <7 on LOS, wrong count, covered receiver, tackle-eligible, illegal motion, short shift, multiple forward passes", () => {
  const base = starterPlays()[0];

  // 1. Only 6 men on LOS -> Illegal Formation (-5 yds)
  const sixOnLos = clonePlay(base);
  const x = sixOnLos.players.find((p) => p.label === "X");
  x.align.onLos = false;
  x.align.dy = -2.0;
  const r1 = checkPlayLegality(sixOnLos);
  assert.equal(r1.legal, false);
  assert.equal(r1.primaryPenalty.rule, "Illegal Formation");
  assert.equal(r1.primaryPenalty.yards, 5);
  assert.equal(r1.checks.los.ok, false);

  // 2. 10 players on field -> Illegal Substitution / Formation (-5 yds)
  const tenMen = clonePlay(base);
  tenMen.players.pop();
  const r2 = checkPlayLegality(tenMen);
  assert.equal(r2.legal, false);
  assert.equal(r2.checks.players.ok, false);

  // 3. Covered TE on LOS running a route -> marked covered & ineligible
  const coveredTe = clonePlay(base);
  const z = coveredTe.players.find((p) => p.label === "Z");
  const te = coveredTe.players.find((p) => p.label === "Y");
  z.align.dx = 16;
  z.align.dy = -0.35;
  z.align.onLos = true;
  te.align.dx = 6.5;
  te.align.dy = -0.35;
  te.align.onLos = true;
  const r3 = checkPlayLegality(coveredTe);
  assert.equal(r3.playerStatus[te.id].covered, true);
  assert.equal(r3.playerStatus[te.id].eligible, false);
  assert.ok(r3.errors.some((e) => e.code === "coveredReceiverRoute"));

  // 4a. Lineman #70 running a route without reporting -> Ineligible Number on Route
  const heavy = clonePlay(starterPlays().find((p) => p.id === "starter_tackle_eligible"));
  const p70 = heavy.players.find((p) => p.num === 70);
  p70.reportedEligible = false;
  const r4a = checkPlayLegality(heavy);
  assert.equal(r4a.legal, false);
  assert.ok(r4a.errors.some((e) => e.code === "ineligibleNumberRoute"));

  // 4b. #70 reports eligible while covered on LOS -> Illegal Formation (Tackle-Eligible)
  p70.reportedEligible = true;
  const wrOutside = heavy.players.find((p) => p.label === "Z");
  wrOutside.align.dx = 16;
  wrOutside.align.dy = -0.35;
  wrOutside.align.onLos = true;
  const r4b = checkPlayLegality(heavy);
  assert.equal(r4b.legal, false);
  assert.ok(r4b.errors.some((e) => e.code === "coveredReportedEligible"));

  // 5a. Motioning a player starting on LOS -> Illegal Motion
  const losMotion = clonePlay(base);
  const xPlayer = losMotion.players.find((p) => p.label === "X");
  losMotion.presnap = [{ kind: "motion", playerId: xPlayer.id, trigger: "snapAtEnd", path: [{ dx: -4, dy: -0.35 }] }];
  const r5a = checkPlayLegality(losMotion);
  assert.equal(r5a.legal, false);
  assert.ok(r5a.errors.some((e) => e.code === "illegalMotionOnLos"));

  // 5b. Forward motion toward LOS at snap -> Illegal Motion
  const fwdMotion = clonePlay(base);
  const hPlayer = fwdMotion.players.find((p) => p.label === "H");
  fwdMotion.presnap = [
    { kind: "motion", playerId: hPlayer.id, trigger: "snapOnCross", path: [{ dx: -4, dy: -3.2 }, { dx: -2, dy: -1.1 }] },
  ];
  const r5b = checkPlayLegality(fwdMotion);
  assert.equal(r5b.legal, false);
  assert.ok(r5b.errors.some((e) => e.code === "illegalMotionForward"));

  // 6. Shift pause < 1.0s -> Illegal Shift
  const badShift = clonePlay(base);
  badShift.presnap = [
    {
      kind: "shift",
      setPause: 0.4,
      moves: [
        { playerId: badShift.players[6].id, path: [{ dx: -3, dy: -5 }], endOnLos: false },
        { playerId: badShift.players[8].id, path: [{ dx: 8, dy: -1.3 }], endOnLos: false },
      ],
    },
  ];
  const r6 = checkPlayLegality(badShift);
  assert.equal(r6.legal, false);
  assert.ok(r6.errors.some((e) => e.code === "illegalShift"));

  // 7. More than 1 forward pass -> Illegal Forward Pass
  const twoPass = clonePlay(base);
  twoPass.ballGraph.nodes.push({ id: "n_pass2", actorId: twoPass.players[7].id, kind: "pass", reads: [] });
  const r7 = checkPlayLegality(twoPass);
  assert.equal(r7.legal, false);
  assert.ok(r7.errors.some((e) => e.rule === "Illegal Forward Pass"));
});

test("Custom routes: all 12 route stamps classify into coverage-recognized keys, and chip delay + sit work", () => {
  const validKeys = new Set([
    "slant", "hitch", "out", "curl", "dig", "post", "corner",
    "go", "shallow", "flat", "wheel", "deepCross", "seam", "stick", "checkdown",
  ]);
  for (const [name, stamp] of Object.entries(ROUTE_STAMPS)) {
    const pts = stamp.build(14, 1);
    const cls = classifyCustomRoute(14, pts, 0);
    assert.ok(validKeys.has(cls.routeKey), `stamp ${name} classified as unexpected key: ${cls.routeKey}`);
  }

  // Chip delay holds receiver at LOS until releaseDelay elapses, then sits at waypoint
  const rec = createPlayer({
    id: "te",
    team: "off",
    role: "Y",
    pos: "TE",
    x: 26.65 + 6.5,
    y: 30 - 0.35,
    speed: 7.4,
    burst: 8.6,
    route: 0.84,
    catch: 0.86,
  });
  rec.home = { x: rec.x, y: rec.y };
  rec.status = "blocking";
  rec.route = compileCustomRoute(rec, { releaseDelay: 0.5, pts: [{ dx: 6.5, dy: 5.0, pace: 1.0, action: "sit" }] }, 26.65, 30);
  const fakeState = { t: 0, los: 30, defense: [], coverage: "cover3", qb: { x: 26.65, y: 25 } };
  for (let i = 0; i < 24; i++) {
    fakeState.t += 1 / 60;
    stepCustomRoute(fakeState, rec, 1 / 60);
    integrate(rec, 1 / 60);
  }
  assert.ok(rec.y < 30.2, `should stay near LOS during 0.5s chip delay (got y=${rec.y})`);
  for (let i = 0; i < 120; i++) {
    fakeState.t += 1 / 60;
    stepCustomRoute(fakeState, rec, 1 / 60);
    integrate(rec, 1 / 60);
  }
  assert.ok(rec.y >= 34.4 && rec.y <= 35.6, `should arrive and sit near y=35 (got y=${rec.y})`);
});

test("Sandbox simulation: executes cleanly across all 14 NFL coverages, all 6 starter plays, and is bit-deterministic", async () => {
  const plays = starterPlays();
  const basePass = plays[0];

  await withoutEngineMath(() => {
    // All 14 NFL coverages
    for (const cov of Object.keys(COVERAGES)) {
      const st = runSandboxPlay(basePass, { coverage: cov, defPersonnel: "auto", runCred: 0.5, seed: 42 });
      assert.equal(st.phase, "dead", `${cov}: reached dead phase`);
      assert.ok(st.result && typeof st.result.yards === "number" && Number.isFinite(st.result.yards), `${cov}: finite result`);
      assert.ok(st.tape.length >= 2, `${cov}: recorded replay tape`);
      assert.ok(st.coverageReveal && st.coverageReveal.coverageName === COVERAGES[cov].name, `${cov}: coverage reveal populated`);
      const last = st.tape[st.tape.length - 1];
      const qbFrame = last.offense.find((p) => p.pos === "QB");
      assert.ok(qbFrame && Number.isFinite(qbFrame.x) && Number.isFinite(qbFrame.y), `${cov}: finite QB position`);
    }

    // All 6 starter plays including run, jet motion, and #70 tackle-eligible
    for (const play of plays) {
      const st = runSandboxPlay(play, { coverage: "cover3", defPersonnel: "nickel", runCred: 0.5, seed: 77 });
      assert.equal(st.phase, "dead", `${play.name}: completed`);
      assert.notEqual(st.result.kind, "penalty", `${play.name}: legal starter play should not draw a penalty`);
      if (play.playType === "run") {
        const threw = st.way?.log.some((e) => e.kind === "throw");
        assert.ok(threw || st.result.kind === "run", `${play.name}: run play resolves as run unless he pulls it to throw`);
      }
      if (play.presnap.some((s) => s.kind === "motion")) {
        assert.ok(st.tape.some((f) => f.phase === "presnap"), `${play.name}: recorded presnap motion frames`);
      }
    }

    // Determinism check
    const runA = runSandboxPlay(basePass, { coverage: "cover2man", defPersonnel: "dime", runCred: 0.3, seed: 999 });
    const runB = runSandboxPlay(basePass, { coverage: "cover2man", defPersonnel: "dime", runCred: 0.3, seed: 999 });
    assert.deepStrictEqual(runA.result, runB.result);
    assert.equal(runA.tape.length, runB.tape.length);
    assert.deepStrictEqual(runA.tape[runA.tape.length - 1], runB.tape[runB.tape.length - 1]);
  });
});

test("Strict NFL vs Sandbox No Flags: illegal formation throws 5-yd flag under Strict rules and runs cleanly under No Flags", () => {
  const illegal = clonePlay(starterPlays()[0]);
  const x = illegal.players.find((p) => p.label === "X");
  x.align.onLos = false;
  x.align.dy = -2.0;

  // Strict NFL rules (default noFlags: false)
  const strictState = runSandboxPlay(illegal, { coverage: "cover3", noFlags: false, seed: 101 });
  assert.equal(strictState.phase, "dead");
  assert.equal(strictState.result.kind, "penalty");
  assert.equal(strictState.result.yards, -5);
  assert.equal(strictState.result.penalty.rule, "Illegal Formation");
  assert.ok(strictState.penalty && strictState.penalty.yards === 5);

  // Sandbox No Flags / Backyard (noFlags: true)
  const backyardState = runSandboxPlay(illegal, { coverage: "cover3", noFlags: true, seed: 101 });
  assert.equal(backyardState.phase, "dead");
  assert.notEqual(backyardState.result.kind, "penalty");
  assert.equal(backyardState.penalty, null);
  assert.ok(backyardState.ignoredFlags.length >= 1);
  assert.equal(backyardState.ignoredFlags[0].rule, "Illegal Formation");
});

const COVERAGE_KEYS = Object.keys(COVERAGES);
const PASS_STARTERS = starterPlays().filter((p) => p.playType !== "run");
const INSIDE_ZONE = starterPlays().find((p) => p.playType === "run");
const BLITZES = ["cover0", "cover1Blitz", "cover1Dog", "fireZone", "simPressure"];
const share = (list, fn) => list.filter(fn).length / list.length;
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

function snaps(play, perCoverage, opts = {}) {
  const out = [];
  for (const coverage of COVERAGE_KEYS) {
    for (let i = 0; i < perCoverage; i++) out.push(runSandboxPlay(play, { coverage, runCred: 0.5, seed: 1002 + i, los: 30, down: 1, togo: 10, ...opts }));
  }
  return out;
}

const thrownTo = (st) => (st.throwInfo && !st.throwInfo.throwaway ? st.throwInfo.targetId : null);

function withReads(play, change) {
  const copy = clonePlay(play);
  setReads(copy, change(copy.ballGraph.nodes.find((n) => n.kind === "pass").reads));
  return copy;
}

test("Runs: inside zone gains about four yards, with stuffs and long gains, and the box and the front change it", () => {
  const yards = Object.fromEntries([0.15, 0.5, 0.85].map((runCred) => [runCred, snaps(INSIDE_ZONE, 12, { runCred }).map((s) => s.result.yards)]));
  const all = Object.values(yards).flat();
  assert.ok(mean(all) > 3 && mean(all) < 6, `average ${mean(all)}`);
  assert.ok(share(all, (y) => y <= 0) > 0.03 && share(all, (y) => y <= 0) < 0.25, `stuffed ${share(all, (y) => y <= 0)}`);
  assert.ok(share(all, (y) => y >= 10) > 0.02 && share(all, (y) => y >= 10) < 0.2, `10 or more ${share(all, (y) => y >= 10)}`);
  assert.ok(new Set(all).size > 60, `${new Set(all).size} different gains`);
  assert.ok(mean(yards[0.15]) > mean(yards[0.85]) + 0.5, "a defense sitting on the run gives up less");
  const dime = snaps(INSIDE_ZONE, 12, { defPersonnel: "dime" }).map((s) => s.result.yards);
  assert.ok(mean(dime) > mean(yards[0.5]), "six defensive backs give up more than the nickel");
});

test("Runs: the line holds the defensive tackles while the back gets to it", () => {
  const held = [];
  for (const coverage of COVERAGE_KEYS) {
    const st = createSandboxPlay(INSIDE_ZONE, { coverage, seed: 1003 });
    let ticks = 0;
    while (st.phase !== "dead") {
      stepSandboxPlay(st);
      for (const d of st.defense) if (d.pos === "DL" && d.engagedBy) ticks += 1;
    }
    held.push(ticks / 60 / st.defense.filter((d) => d.pos === "DL").length);
  }
  assert.ok(mean(held) > 0.6, `a tackle is blocked for ${mean(held)} s`);
});

test("Runs: nobody runs through his own men", () => {
  for (const coverage of COVERAGE_KEYS) {
    const st = createSandboxPlay(INSIDE_ZONE, { coverage, seed: 1005 });
    while (st.phase !== "dead") {
      stepSandboxPlay(st);
      const back = st.byId[st.carrier];
      if (!back || back === st.qb) continue;
      for (const b of st.blockers) if (b.pos === "OL") assert.ok(Math.hypot(b.x - back.x, b.y - back.y) > 0.4, `${coverage}: the back is inside ${b.label} at ${st.t.toFixed(2)} s`);
    }
  }
});

// A counter to the right: a guard and a tight end pull, everybody else blocks down.
function counterRight() {
  const play = createBlankPlay({ personnel: "12", snapKind: "gun" });
  const at = (label) => play.players.find((p) => p.label === label);
  play.playType = "run";
  for (const p of play.players) if (p.pos !== "QB") play.assignments[p.id] = { role: "block", block: p.pos === "WR" ? { kind: "stalk", dir: 0 } : { kind: "runDrive", dir: -1 } };
  for (const label of ["LG", "U"]) play.assignments[at(label).id] = { role: "block", block: { kind: "pullLead", dir: 1 } };
  play.assignments[at("RB").id] = { role: "runner", run: { pts: [[-3, -4], [1, -2.5], [3.5, 0.5], [4.5, 9]].map(([dx, dy]) => ({ dx, dy })) } };
  return play;
}

test("Runs: men on Pull & Lead leave the line and get to the hole, and the run still gains", () => {
  const play = counterRight();
  for (const coverage of COVERAGE_KEYS) {
    const st = createSandboxPlay(play, { coverage, seed: 1003 });
    const pullers = st.offense.filter((p) => play.assignments[p.id].block?.kind === "pullLead");
    const far = new Map(pullers.map((p) => [p, 0]));
    while (st.phase !== "dead" && st.t < 1.5) {
      stepSandboxPlay(st);
      for (const p of pullers) far.set(p, Math.max(far.get(p), p.x - p.home.x));
    }
    for (const [p, yards] of far) assert.ok(yards > 2, `${coverage}: ${p.label} goes ${yards.toFixed(1)} yards toward the hole`);
  }
  const yards = snaps(play, 15).map((s) => s.result.yards);
  assert.ok(mean(yards) > 3 && mean(yards) < 5.5, `average ${mean(yards)}`);
});

test("Play Type: every starter and an untouched New Play plays out as a pass and as a run against every coverage", () => {
  for (const base of [...starterPlays(), createBlankPlay({ personnel: "11" })]) {
    for (const playType of ["pass", "run"]) {
      const play = clonePlay(base);
      if (play.playType !== playType) {
        play.playType = playType;
        matchPlayType(play);
        tidyReads(play);
      }
      for (const coverage of COVERAGE_KEYS) {
        for (const seed of [1002, 1003, 1004]) {
          const what = `${base.name} as a ${playType}, ${coverage}, seed ${seed}`;
          let st;
          assert.doesNotThrow(() => { st = runSandboxPlay(play, { coverage, runCred: 0.5, seed, los: 30, down: 1, togo: 10 }); }, what);
          assert.ok(st.phase === "dead" && Number.isFinite(st.result.yards) && st.result.t < 15, `${what}: ${JSON.stringify(st.result)}`);
        }
      }
    }
  }
});

test("Passes: no two pass blockers stand on one spot for a second", () => {
  let both = 0;
  let all = 0;
  for (const play of [...PASS_STARTERS, createBlankPlay({ personnel: "11" })]) {
    for (const st of snaps(play, 2)) {
      const ids = new Set(st.blockers.map((b) => b.id));
      const run = {};
      let longest = 0;
      for (const f of st.tape) {
        if (f.phase === "presnap") continue;
        const men = f.offense.filter((o) => ids.has(o.id));
        for (let i = 0; i < men.length; i++) {
          for (let j = i + 1; j < men.length; j++) {
            const pair = men[i].id + men[j].id;
            run[pair] = Math.hypot(men[i].x - men[j].x, men[i].y - men[j].y) < 0.5 ? (run[pair] || 0) + 1 : 0;
            longest = Math.max(longest, run[pair]);
          }
        }
      }
      all += 1;
      if (longest >= 30) both += 1;
    }
  }
  assert.ok(both / all < 0.03, `${both} of ${all} snaps`);
});

test("Passes: an untouched New Play is playable but no better than a drawn one: four deep men hold it, and he is not sacked all day", () => {
  const list = snaps(createBlankPlay({ personnel: "11" }), 20);
  const kind = (from, k) => share(from, (s) => s.result.kind === k);
  // Nobody short to throw to, so he goes down more than on any starter.
  assert.ok(kind(list, "sack") < 0.26, `sacks ${kind(list, "sack")}`);
  const caught = kind(list.filter(thrownTo), "complete");
  assert.ok(caught > 0.25 && caught < 0.55, `completions ${caught}`);
  assert.ok(new Set(list.map(thrownTo).filter(Boolean)).size >= 4);
  const yards = (from) => mean(from.map((s) => s.result.yards));
  const against = (...keys) => yards(list.filter((s) => keys.includes(s.coverageKey)));
  assert.ok(against("cover3", "cover0") > against("cover4", "palms") + 1, `${against("cover3", "cover0")} against three deep or none, ${against("cover4", "palms")} against four`);
  const drawn = yards(PASS_STARTERS.flatMap((play) => snaps(play, 8)));
  for (const from of [list, snaps(createBlankPlay({ personnel: "00" }), 20)]) assert.ok(yards(from) < drawn - 1, `${yards(from)} against ${drawn}`);
});

test("Passes: four rushers never leave an end unblocked, but for the one a rollout leaves out wide", () => {
  for (const play of [...PASS_STARTERS, ...["11", "13", "22"].map((personnel) => createBlankPlay({ personnel }))]) {
    for (const coverage of ["cover1", "cover2", "cover3", "cover4"]) {
      const st = createSandboxPlay(play, { coverage, seed: 1002 });
      while (!st.rushers?.some((d) => d.rush)) stepSandboxPlay(st);
      for (const d of st.rushers) assert.ok(d.rush.blockerId || (st.bootSide && (d.rush.contain || d.rush.chaseFake)), `${play.name} ${coverage}: nobody has ${d.label}`);
    }
  }
});

test("Passes: sacks, scrambles and throwaways all happen, most throws are caught, and who gets the ball depends on the coverage", () => {
  const all = [];
  for (const play of PASS_STARTERS) {
    const list = snaps(play, 9);
    all.push(...list);
    const targets = new Set(list.map(thrownTo).filter(Boolean));
    assert.ok(targets.size >= 3, `${play.name}: ${targets.size} receivers thrown to`);
    assert.ok(share(list, (s) => s.result.td && s.result.yards > 40) < 0.05, `${play.name}: long touchdowns are rare`);
  }
  const kind = (k) => share(all, (s) => s.result.kind === k);
  const throws = all.filter(thrownTo);
  const caught = share(throws, (s) => s.result.kind === "complete");
  assert.ok(kind("sack") > 0.02 && kind("sack") < 0.1, `sacks ${kind("sack")}`);
  assert.ok(kind("scramble") > 0.005 && kind("scramble") < 0.08, `scrambles ${kind("scramble")}`);
  const away = share(all, (s) => s.throwInfo?.throwaway);
  assert.ok(away > 0.01 && away < 0.08, `throwaways ${away}`);
  assert.ok(caught > 0.53 && caught < 0.7, `completions ${caught}`);
  assert.ok(share(throws, (s) => s.result.kind === "int") < 0.05);
});

test("Passes: one outside fade does not beat every coverage", () => {
  const play = createBlankPlay({ personnel: "11" });
  const x = play.players.find((p) => p.label === "X");
  play.assignments[x.id].route.pts = [[-21, 1], [-24, 8], [-24, 30]].map(([dx, dy]) => ({ dx, dy, pace: 1, action: "run" }));
  const node = play.ballGraph.nodes.find((n) => n.kind === "pass");
  node.reads = [x.id, ...node.reads.filter((id) => id !== x.id)];
  const list = snaps(play, 15);
  assert.ok(mean(list.map((s) => s.result.yards)) < 12, `average ${mean(list.map((s) => s.result.yards))}`);
  assert.ok(share(list.filter(thrownTo), (s) => s.result.kind === "complete") < 0.6);
  for (const coverage of ["cover1", "cover3"]) {
    const st = createSandboxPlay(play, { coverage, seed: 1003 });
    while (st.phase !== "dead" && st.t < 2.4) stepSandboxPlay(st);
    const r = st.byId[x.id];
    const gap = Math.min(...st.defense.map((d) => Math.hypot(d.x - r.x, d.y - r.y)));
    assert.ok(gap < 5, `${coverage}: nobody is within ${gap.toFixed(1)} yards of him`);
  }
});

test("Passes: each corner's zone is on his own side, whichever side is strong", () => {
  for (const personnel of ["11", "10", "12", "00", "heavy"]) {
    for (const spec of [createBlankPlay({ personnel }), mirrorPlay(createBlankPlay({ personnel }))]) {
      for (const coverage of COVERAGE_KEYS) {
        const { defense, zones } = createSandboxPlay(spec, { coverage, seed: 1002 });
        const [left, right] = ["LCB", "RCB"].map((role) => defense.find((d) => d.role === role).ai.assign);
        if (left.t === "zone" && right.t === "zone") assert.ok(zones[left.zone].lx < zones[right.zone].lx, `${personnel} ${coverage}: the corners cross`);
      }
    }
  }
});

test("Passes: a blitz gets to the passer more often than four rushers do", () => {
  // Sacks alone are too rare to compare on this many snaps.
  const gotThere = (s) => s.result.kind === "sack" || s.tape.some((f) => {
    if (f.phase !== "live" || f.t > Math.min(2.5, s.throwInfo?.t ?? 2.5)) return false;
    const qb = f.offense.find((p) => p.id === s.qb.id);
    return s.rushers.some(({ id }) => { const d = f.defense.find((p) => p.id === id); return Math.hypot(d.x - qb.x, d.y - qb.y) < 1.5; });
  });
  const list = PASS_STARTERS.flatMap((play) => snaps(play, 15));
  const [blitz, four] = [true, false].map((is) => share(list.filter((s) => BLITZES.includes(s.coverageKey) === is), gotThere));
  assert.ok(blitz > 1.6 * four, `${blitz} against ${four}`);
});

const NOBODY_LEFT = ["cover0", "cover1Dog"];
const againstEach = (play, count, seed) => NOBODY_LEFT.map((coverage) => Array.from({ length: count }, (_, i) => runSandboxPlay(play, { coverage, runCred: 0.5, seed: seed + i, los: 30, down: 1, togo: 10 })));
const sacks = (list) => list.filter((s) => s.result.kind === "sack");

test("Passes: the end a rollout leaves alone gets home now and then, not the same way every time, and a block stops him", () => {
  const flood = PASS_STARTERS.find((p) => p.name.startsWith("Jet"));
  const all = againstEach(flood, 120, 61000);
  for (const list of all) {
    const byEnd = sacks(list).filter((s) => s.byId[s.result.by].pos === "EDGE");
    const { coverageKey } = list[0];
    assert.ok(byEnd.length > 1 && byEnd.length < 0.15 * list.length, `${coverageKey}: ${byEnd.length} of ${list.length}`);
    const ways = new Set(byEnd.map((s) => `${s.result.t.toFixed(1)} s for ${s.result.yards.toFixed(1)}`));
    assert.ok(ways.size > byEnd.length / 2, `${coverageKey}: ${byEnd.length} sacks, only ${[...ways].join(", ")}`);
    assert.ok(list.some((s) => thrownTo(s) && s.throwInfo.t < 1.3), `${coverageKey}: he never gets rid of it early`);
  }
  assert.ok(all.flat().some((s) => s.pulledUp), "he never pulls up");
  const slid = clonePlay(flood);
  slideLine(slid, 1);
  const kept = clonePlay(flood);
  kept.assignments[kept.players.find((p) => p.label === "Y").id] = { role: "block", block: { kind: "passPro", dir: 0 } };
  for (const play of [slid, kept]) {
    for (const list of againstEach(play, 60, 61000)) assert.ok(sacks(list).length < 0.03 * list.length, `${list[0].coverageKey}: ${sacks(list).length} sacks with him blocked`);
  }
});

test("Passes: a lineman set to slide steps that way, and most of the line set one way is the same as sliding the line", () => {
  const LINE = ["LT", "LG", "C", "RG", "RT"];
  const setTo = (play, kind, labels) => {
    const copy = clonePlay(play);
    for (const p of copy.players) if (labels.includes(p.label)) copy.assignments[p.id] = { role: "block", block: { kind, dir: kind === "slideRight" ? 1 : 0 } };
    return copy;
  };
  const whoHasWhom = (play, coverage) => {
    const st = createSandboxPlay(play, { coverage, seed: 1002 });
    while (!st.rushers?.some((d) => d.rush)) stepSandboxPlay(st);
    return st.rushers.map((d) => `${d.label} ${st.byId[d.rush.blockerId]?.label || "free"}`).join(", ");
  };
  const smash = PASS_STARTERS.find((p) => p.name.includes("Smash"));
  const [left, right] = [-1, 1].map((slide) => ({ ...setTo(smash, "passPro", LINE), protection: { slide } }));
  for (const coverage of COVERAGE_KEYS) {
    assert.equal(whoHasWhom(setTo(left, "slideRight", LINE), coverage), whoHasWhom(setTo(right, "slideRight", LINE), coverage), `${coverage}: all five`);
    assert.equal(whoHasWhom(setTo(left, "slideRight", ["C", "RG", "RT"]), coverage), whoHasWhom(right, coverage), `${coverage}: the center and the right side`);
  }
  assert.notEqual(whoHasWhom(left, "cover0"), whoHasWhom(right, "cover0"));
  for (const [line, tackle, kind, end] of [[left, "RT", "slideRight", "RE"], [right, "LT", "slideLeft", "LE"]]) {
    for (const coverage of ["cover0", "cover1Dog"]) {
      const men = (play) => whoHasWhom(play, coverage).split(", ");
      assert.ok(men(line).includes(`${end} free`), `${coverage}: ${end} is not free to start with`);
      const slid = men(setTo(line, kind, [tackle]));
      assert.ok(slid.includes(`${end} ${tackle}`), `${coverage}: ${tackle} set to slide out does not take the end: ${slid.join(", ")}`);
      assert.equal(slid.filter((m) => m.endsWith(" free")).length, 1, `${coverage}: ${slid.join(", ")}`);
    }
  }
  for (const play of PASS_STARTERS) {
    const turned = clonePlay(play);
    slideLine(turned, -play.protection.slide);
    for (const p of turned.players) {
      const { block } = turned.assignments[p.id];
      if (/^slide/.test(block?.kind)) assert.deepEqual(block, turned.protection.slide > 0 ? { kind: "slideRight", dir: 1 } : { kind: "slideLeft", dir: -1 }, `${play.name}: ${p.label} turns with the line`);
    }
    slideLine(turned, play.protection.slide);
    assert.deepEqual(turned, play, `${play.name}: and back`);
  }
});

test("Passes: a deep drop, play-action or a rollout from under center is not a sack every time everybody comes", () => {
  for (const style of ["5step", "pa", "boot"]) {
    const play = createBlankPlay({ personnel: "12", snapKind: "under" });
    play.drop = { style, bootDir: 1 };
    const y = play.players.find((p) => p.label === "Y");
    play.assignments[y.id] = { role: "route", route: { releaseDelay: 0, pts: [{ dx: 1, dy: 5, pace: 1, action: "cut" }, { dx: 9, dy: 6, pace: 1, action: "cut" }] } };
    setReads(play, defaultReads(play.players, play.assignments));
    for (const list of againstEach(play, 40, 62000)) assert.ok(sacks(list).length < 0.4 * list.length, `${style} ${list[0].coverageKey}: ${sacks(list).length} of ${list.length}`);
  }
});

test("Passes: a man nobody blocks on a deep drop does not end it with the same sack again and again", () => {
  for (const [snapKind, backBlocks] of [["under", false], ["gun", false], ["gun", true]]) {
    const play = createBlankPlay({ personnel: "11", snapKind });
    play.drop = { style: "5step", bootDir: 1 };
    const idOf = (label) => play.players.find((p) => p.label === label).id;
    for (const [label, pts] of [["X", [[-16, 12], [-6, 28]]], ["Z", [[15, 14], [0, 15]]], ["Y", [[3, 5], [-10, 7]]]]) {
      play.assignments[idOf(label)] = { role: "route", route: { releaseDelay: 0, pts: pts.map(([dx, dy], i) => ({ dx, dy, pace: 1, action: i ? "run" : "cut" })) } };
    }
    if (backBlocks) play.assignments[idOf("RB")] = { role: "block", block: { kind: "passPro", dir: 0 } };
    setReads(play, defaultReads(play.players, play.assignments));
    for (const list of againstEach(play, 100, 71000)) {
      const ways = {};
      for (const { result } of sacks(list)) {
        const way = `${result.by} at ${result.t.toFixed(1)} s for ${Math.round(result.yards * 2) / 2}`;
        ways[way] = (ways[way] || 0) + 1;
      }
      for (const [way, count] of Object.entries(ways)) assert.ok(count < 0.11 * list.length, `${snapKind} ${list[0].coverageKey}: ${way} on ${count} of ${list.length}`);
    }
  }
});

test("Passes: the film card's distance is the real one, and he is only hurried with a rusher loose near him", () => {
  for (const play of PASS_STARTERS) {
    for (const s of snaps(play, 4).filter(thrownTo)) {
      const { t, targetId, sep, why } = s.throwInfo;
      const f = s.tape.reduce((m, g) => (Math.abs(g.t - t) < Math.abs(m.t - t) ? g : m));
      const at = (p) => Math.min(...f.defense.map((d) => Math.hypot(d.x - p.x, d.y - p.y)));
      assert.ok(Math.abs(at(f.offense.find((p) => p.id === targetId)) - sep) < 0.6, `${play.name} ${s.coverageKey}: says ${sep}`);
      if (why === "pressure" && !s.escape) assert.ok(at(f.offense.find((p) => p.id === s.qb.id)) < 3.6, `${play.name} ${s.coverageKey}: nobody is near him`);
    }
  }
});

test("Reads: a receiver set to Off is never thrown to, and moving one to first gets him more throws", () => {
  for (const play of PASS_STARTERS) {
    const { reads } = play.ballGraph.nodes.find((n) => n.kind === "pass");
    const count = (list, id) => list.filter((s) => thrownTo(s) === id).length;
    const asDrawn = snaps(play, 5);
    let before = 0;
    let after = 0;
    for (const id of reads) {
      assert.equal(count(snaps(withReads(play, (r) => r.filter((x) => x !== id)), 2), id), 0, `${play.name}: ${id} is off`);
      if (id === reads[0]) continue;
      const was = count(asDrawn, id);
      const first = count(snaps(withReads(play, (r) => [id, ...r.filter((x) => x !== id)]), 5), id);
      // Two throws of luck: a man who is rarely open is thrown to a handful of times either way.
      assert.ok(first >= was - 2, `${play.name}: ${id} first gets ${first}, was ${was}`);
      before += was;
      after += first;
    }
    assert.ok(after > before * 1.2, `${play.name}: moved to first they get ${after}, were ${before}`);
    assert.ok(snaps(withReads(play, () => []), 2).every((s) => !thrownTo(s)), `${play.name}: nobody is on`);
  }
});

test("Reads: a receiver whose route was cleared is not thrown to", () => {
  const play = clonePlay(PASS_STARTERS[0]);
  const [first] = play.ballGraph.nodes.find((n) => n.kind === "pass").reads;
  play.assignments[first].route.pts = [];
  assert.ok(snaps(play, 3).every((s) => thrownTo(s) !== first));
});

test("The replay ends where the result says, every position is a number, and no two coverages play out alike", () => {
  for (const play of starterPlays()) {
    const seen = new Map();
    for (const coverage of COVERAGE_KEYS) {
      const opts = { coverage, seed: 1004, los: 30 };
      const st = runSandboxPlay(play, opts);
      assert.deepStrictEqual(runSandboxPlay(play, opts).tape, st.tape, `${play.name} ${coverage}: same snap, same tape`);
      for (const f of st.tape) for (const p of [...f.offense, ...f.defense]) assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y), `${play.name} ${coverage}: ${p.id}`);
      for (const d of st.defense) assert.ok(Number.isFinite(d.ai.react) && d.ai.react > 0, `${d.id} reacts in ${d.ai.react}`);
      const last = st.tape[st.tape.length - 1];
      const { kind, carrierId, yards, td } = st.result;
      const who = carrierId || (kind === "sack" ? st.qb.id : null);
      if (who && !td) assert.ok(Math.abs(last.offense.find((p) => p.id === who).y - st.los - yards) < 0.06, `${play.name} ${coverage}: ${kind} for ${yards}`);
      const end = JSON.stringify(last.defense.map((p) => [p.x, p.y]));
      assert.ok(!seen.has(end), `${play.name}: ${coverage} plays like ${seen.get(end)}`);
      seen.set(end, coverage);
    }
  }
});

test("QB1 invariance & playbook/js/sim math hygiene: SIM_ID unchanged and no engine Math.* or ** in playbook/js/sim", () => {
  // QB1 simulation hash is untouched
  assert.equal(simId(), SIM_ID, "qb/js/sim hash must remain bit-identical to shipped SIM_ID");

  // playbook/js/sim uses qb/js/sim/math.js instead of approximated Math.* or **
  const EXACT = [
    "abs", "ceil", "floor", "round", "trunc", "sign", "max", "min", "sqrt",
    "imul", "clz32", "fround", "PI", "E", "LN2", "LN10", "LOG2E", "LOG10E", "SQRT2", "SQRT1_2",
  ];
  const ENGINE_MATH = new RegExp(`\\bMath\\b(?!\\.(${EXACT.join("|")})\\b)`);
  const POWER = /\*\*/;
  const files = fs.readdirSync(PLAYBOOK_SIM_DIR).filter((f) => f.endsWith(".js")).sort();
  assert.ok(files.length >= 5);
  const bad = [];
  for (const f of files) {
    fs.readFileSync(path.join(PLAYBOOK_SIM_DIR, f), "utf8").split("\n").forEach((line, i) => {
      if (ENGINE_MATH.test(line) || POWER.test(line)) bad.push(`${f}:${i + 1}: ${line.trim()}`);
    });
  }
  assert.deepEqual(bad, [], `Approximated engine Math or ** in playbook/js/sim:\n  ${bad.join("\n  ")}`);
});

const smash = () => clonePlay(starterPlays().find((p) => p.id === "starter_gun_smash"));
function watchMan(spec, id, seed, each) {
  const s = createSandboxPlay(spec, { coverage: "cover3", los: 30, seed, recordTape: false });
  for (let i = 0; i < 1500 && s.phase !== "dead"; i++) {
    stepSandboxPlay(s);
    if (s.phase === "live" || (s.phase === "air" && s.ball.targetId !== id)) each(s.byId[id], s);
  }
  return s;
}

test("A drawn route that ends coming back settles at its last point", () => {
  const spec = smash();
  spec.assignments.p9.route = { releaseDelay: 0, pts: [{ dx: -16, dy: 6, pace: 1, action: "cut" }, { dx: -16, dy: 4, pace: 1, action: "run" }] };
  let settled = 0;
  for (const seed of [1002, 1003, 1004, 1005]) {
    watchMan(spec, "p9", seed, (x, s) => {
      if (!x.route.finished) return;
      settled++;
      assert.ok(x.y - s.los > 3, `X at ${(x.y - s.los).toFixed(1)}`);
    });
  }
  assert.ok(settled > 0);
});

test("A sit spot drawn behind the line stays behind it", () => {
  const spec = smash();
  spec.assignments.p6 = { role: "route", route: { releaseDelay: 0, pts: [{ dx: 8, dy: -3, pace: 1, action: "sit" }] } };
  let spot = null;
  watchMan(spec, "p6", 1002, (rb, s) => rb.route.sitSpot && (spot = rb.route.sitSpot.y - s.los));
  assert.ok(spot !== null && spot <= -2.5, `sat at ${spot}`);
});

test("A long motion before the snap doesn't use up the play's time limit", () => {
  const spec = smash();
  spec.presnap = [{ kind: "motion", playerId: "p8", trigger: "snapAtEnd", path: [20, -20, 20, -20].map((dx) => ({ dx, dy: -2, speedFrac: 0.88 })) }];
  const s = runSandboxPlay(spec, { coverage: "cover3", los: 30, seed: 1002, recordTape: false });
  assert.equal(s.phase, "dead");
  assert.ok(s.result);
});
