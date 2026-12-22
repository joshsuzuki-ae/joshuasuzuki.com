// Headless tests for Playbook Designer M1: PlaySpec v1 schema/mirror, live NFL
// legality checker (Strict NFL 5-yd flags vs Sandbox No Flags), custom waypoint
// routes, full Sandbox simulation across all 14 NFL coverages, and QB1 invariance.
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { COVERAGES } from "../qb/js/sim/defense.js";
import { createPlayer, integrate } from "../qb/js/sim/players.js";
import { SIM_ID } from "../qb/js/app/sim-id.js";
import { simId } from "./qb-sim/build-first-snaps.mjs";

import {
  SCHEMA_VERSION,
  starterPlays,
  createBlankPlay,
  clonePlay,
  mirrorPlay,
  serializePlay,
  parsePlay,
} from "../playbook/js/sim/schema.js";
import { checkPlayLegality } from "../playbook/js/sim/nfl-rules.js";
import { ROUTE_STAMPS, classifyCustomRoute, compileCustomRoute, stepCustomRoute } from "../playbook/js/sim/custom-routes.js";
import { runSandboxPlay } from "../playbook/js/sim/runner.js";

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
        assert.equal(st.result.kind, "run", `${play.name}: run play resolves as run`);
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
