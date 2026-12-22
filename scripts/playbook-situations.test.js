import test from "node:test";
import assert from "node:assert/strict";

import { COVERAGES } from "../qb/js/sim/defense.js";
import { END_LINE_OPP, GOAL_OPP } from "../qb/js/sim/field.js";
import { teamByCode } from "../qb/js/render/teams.js";
import { checkPlayLegality } from "../playbook/js/sim/nfl-rules.js";
import { parsePlay, serializePlay, starterPlays } from "../playbook/js/sim/schema.js";
import { createSandboxPlay, runSandboxPlay } from "../playbook/js/sim/runner.js";
import {
  COMPARISON_SNAPS,
  REAL_SITUATIONS,
  comparisonSeeds,
  formatDownDistance,
  judgeSituationPlay,
  runSituationMatchup,
  situationById,
  situationCoverageName,
  situationRunOptions,
} from "../playbook/js/sim/situations.js";

test("catalog has 6 to 8 verified real NFL situations across categories and outcomes", () => {
  assert.ok(REAL_SITUATIONS.length >= 6 && REAL_SITUATIONS.length <= 8, `expected 6..8 situations, got ${REAL_SITUATIONS.length}`);

  const ids = new Set();
  const categories = new Set();
  let workedCount = 0;
  let failedCount = 0;

  for (const sit of REAL_SITUATIONS) {
    assert.ok(sit.id && !ids.has(sit.id), `duplicate or empty id: ${sit.id}`);
    ids.add(sit.id);
    assert.ok(Array.isArray(sit.categories) && sit.categories.length > 0, `missing categories on ${sit.id}`);
    for (const c of sit.categories) categories.add(c);
    assert.equal(situationById(sit.id), sit);

    assert.ok(teamByCode(sit.offense), `unknown offense team code: ${sit.offense}`);
    assert.ok(teamByCode(sit.defense), `unknown defense team code: ${sit.defense}`);
    assert.ok(sit.title && sit.game && sit.date && sit.quarter && sit.clock && sit.spotLabel && sit.stakes);
    assert.ok(Number.isInteger(sit.offenseScore) && Number.isInteger(sit.defenseScore));
    assert.ok(sit.down >= 1 && sit.down <= 4);
    assert.ok(sit.los >= 1 && sit.los <= GOAL_OPP - 1);
    assert.ok(sit.togo >= 1 && sit.los + sit.togo <= GOAL_OPP);
    assert.ok(sit.winKind === "td" || sit.winKind === "firstDown");
    assert.ok(COVERAGES[sit.defSetup.coverageKey], `unknown coverage: ${sit.defSetup.coverageKey}`);
    assert.ok(situationCoverageName(sit).length > 0);
    assert.ok(formatDownDistance(sit.down, sit.togo, sit.los).includes("&"));

    assert.ok(sit.coach.name && sit.coach.callName && sit.coach.play && sit.coach.realSummary);
    assert.equal(typeof sit.coach.worked, "boolean");
    if (sit.coach.worked) workedCount += 1;
    else failedCount += 1;
  }

  assert.ok(categories.has("goal-line"), "missing goal-line category");
  assert.ok(categories.has("4th-short"), "missing 4th-short category");
  assert.ok(categories.has("last-seconds"), "missing last-seconds category");
  assert.ok(workedCount >= 2, "need at least 2 calls that worked");
  assert.ok(failedCount >= 2, "need at least 2 calls that failed");
});

test("every coach real call is legal PlaySpec v1 and round-trips cleanly", () => {
  for (const sit of REAL_SITUATIONS) {
    const leg = checkPlayLegality(sit.coach.play);
    assert.equal(leg.legal, true, `${sit.id} coach play illegal: ${JSON.stringify(leg.errors)}`);
    assert.equal(leg.errors.length, 0, `${sit.id} coach play errors: ${JSON.stringify(leg.errors)}`);
    assert.equal(leg.warnings.length, 0, `${sit.id} coach play warnings: ${JSON.stringify(leg.warnings)}`);

    const parsed = parsePlay(serializePlay(sit.coach.play));
    assert.equal(parsed.players.length, 11, `${sit.id} coach play failed JSON roundtrip`);
  }
});

test("judgeSituationPlay scores TD and 1st-down goals accurately", () => {
  const tdSit = situationById("sb49-at-the-one");
  const fdSit = situationById("sb17-70-chip");

  assert.equal(judgeSituationPlay(tdSit, { kind: "complete", yards: 1, td: true, turnover: false }).won, true);
  assert.equal(judgeSituationPlay(tdSit, { kind: "complete", yards: 0.9, td: false, turnover: false }).won, false);
  assert.equal(judgeSituationPlay(tdSit, { kind: "int", yards: 0, td: false, turnover: true }).won, false);
  assert.equal(judgeSituationPlay(tdSit, { kind: "penalty", yards: -5, td: false, turnover: false, penalty: { rule: "Illegal formation" } }).won, false);

  assert.equal(judgeSituationPlay(fdSit, { kind: "run", yards: 1.0, td: false, turnover: false }).won, true);
  assert.equal(judgeSituationPlay(fdSit, { kind: "run", yards: 43, td: true, turnover: false }).won, true);
  assert.equal(judgeSituationPlay(fdSit, { kind: "run", yards: 0.8, td: false, turnover: false }).won, false);
  assert.equal(judgeSituationPlay(fdSit, { kind: "complete", yards: 2.0, td: false, turnover: true }).won, false);
  assert.equal(judgeSituationPlay(fdSit, { kind: "fumble", yards: 3.0, td: false, turnover: true }).won, false);
  assert.equal(judgeSituationPlay(fdSit, { kind: "sack", yards: -6, td: false, turnover: false }).won, false);
  assert.equal(judgeSituationPlay(fdSit, { kind: "incomplete", yards: 0, td: false, turnover: false }).won, false);
});

test("every situation runs its exact configured coverage and keeps goal-line defenders in bounds", () => {
  for (const sit of REAL_SITUATIONS) {
    const state = createSandboxPlay(sit.coach.play, situationRunOptions(sit, 701));
    assert.equal(state.los, sit.los);
    assert.equal(state.coverageKey, sit.defSetup.coverageKey, `${sit.id} expected coverage ${sit.defSetup.coverageKey}, got ${state.coverageKey}`);
    for (const d of state.defense) {
      assert.ok(d.y <= END_LINE_OPP, `${sit.id}: defender ${d.id} y=${d.y} past back of end zone`);
      assert.ok(d.show.y <= END_LINE_OPP, `${sit.id}: defender ${d.id} show.y=${d.show.y} past back of end zone`);
    }
    const run = runSandboxPlay(sit.coach.play, situationRunOptions(sit, 701));
    assert.ok(run.result && typeof run.result.yards === "number" && Number.isFinite(run.result.yards));
  }
});

test("runSituationMatchup runs both plays on identical seeds and defense deterministically", () => {
  const sit = situationById("sb58-tom-and-jerry");
  const playerPlay = starterPlays()[0];
  const seeds = comparisonSeeds(COMPARISON_SNAPS);
  assert.equal(seeds.length, COMPARISON_SNAPS);
  assert.equal(new Set(seeds).size, COMPARISON_SNAPS);

  const a = runSituationMatchup(sit, playerPlay, 8);
  const b = runSituationMatchup(sit, playerPlay, 8);
  assert.deepEqual(a, b);
  assert.equal(a.snaps, 8);
  assert.equal(a.player.snaps, 8);
  assert.equal(a.coach.snaps, 8);
  assert.ok(a.player.wins >= 0 && a.player.wins <= 8);
  assert.ok(a.coach.wins >= 0 && a.coach.wins <= 8);
  assert.ok(Number.isFinite(a.player.avgYards) && Number.isFinite(a.coach.avgYards));
});
