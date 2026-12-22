import test from "node:test";
import assert from "node:assert/strict";

import { COVERAGES } from "../qb/js/sim/defense.js";
import { END_LINE_OPP, GOAL_OPP } from "../qb/js/sim/field.js";
import { teamByCode } from "../qb/js/render/teams.js";
import { checkPlayLegality } from "../playbook/js/sim/nfl-rules.js";
import { createBlankPlay, parsePlay, serializePlay, starterPlays } from "../playbook/js/sim/schema.js";
import { giveBall, matchPlayType } from "../playbook/js/app/assign.js";
import { createSandboxPlay, runSandboxPlay } from "../playbook/js/sim/runner.js";
import { renderPlayFieldSvg, renderTeamChipSvg } from "../playbook/js/render/compare-svg.js";
import {
  COMPARISON_SNAPS,
  REAL_SITUATIONS,
  compareMatchup,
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
  assert.match(judgeSituationPlay(tdSit, { kind: "incomplete", yards: 0, td: false, turnover: false }).reason, /no score/i);
  assert.match(judgeSituationPlay(fdSit, { kind: "run", yards: -1.1, td: false, turnover: false }).reason, /^Lost 1\.1 yds/);
  assert.match(judgeSituationPlay(fdSit, { kind: "run", yards: 0, td: false, turnover: false }).reason, /^No gain —/);
  for (const sit of REAL_SITUATIONS) {
    assert.doesNotMatch(sit.coach.drawingNote || "", /^Our drawing\b/i, `${sit.id}: duplicate Our drawing prefix`);
  }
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

test("coordinator titles match historical season titles", () => {
  assert.match(situationById("2009-ne-ind-4th-and-2").coach.name, /QB Coach Bill O'Brien/);
  assert.doesNotMatch(situationById("2009-ne-ind-4th-and-2").coach.name, /OC Bill O'Brien/);
  assert.match(situationById("sb49-at-the-one").coach.name, /OC Darrell Bevell/);
  assert.match(situationById("sb34-one-yard-short").coach.name, /OC Les Steckel/);
  assert.match(situationById("2020-div-henne-4th-and-1").coach.name, /OC Eric Bieniemy/);
});

test("recordTape: false matches full replay results bit-for-bit", () => {
  for (const sit of REAL_SITUATIONS) {
    const opts = situationRunOptions(sit, 701);
    const withTape = runSandboxPlay(sit.coach.play, opts);
    const noTape = runSandboxPlay(sit.coach.play, { ...opts, recordTape: false });
    assert.deepEqual(noTape.result, withTape.result, `${sit.id} result differed with recordTape: false`);
    assert.ok(withTape.tape.length > 0);
    assert.equal(noTape.tape.length, 0);
  }
});

test("compareMatchup calls close results too close to call and names a winner only beyond luck", () => {
  const makeSummary = (wins, total, winMask) => ({
    snaps: total,
    wins,
    winRate: wins / total,
    outcomes: winMask.map((won, i) => ({ seed: 701 + i * 37, won })),
  });

  // 12 vs 15 out of 24 (within luck even with minimal discordance) -> too close to call
  const p24 = Array.from({ length: 24 }, (_, i) => i < 12);
  const c24 = Array.from({ length: 24 }, (_, i) => i < 15);
  const v24 = compareMatchup(makeSummary(12, 24, p24), makeSummary(15, 24, c24));
  assert.equal(v24.winner, "tie");
  assert.equal(v24.tooClose, true);
  assert.match(v24.summary, /too close to call/i);
  assert.doesNotMatch(v24.summary, /had the edge/i);

  // Dead even 50 vs 50 out of 100 -> tied
  const pEven = Array.from({ length: 100 }, (_, i) => i < 50);
  const cEven = Array.from({ length: 100 }, (_, i) => i >= 25 && i < 75);
  const vEven = compareMatchup(makeSummary(50, 100, pEven), makeSummary(50, 100, cEven));
  assert.equal(vEven.winner, "tie");
  assert.equal(vEven.tooClose, true);
  assert.match(vEven.summary, /Tied over 100 snaps \(50 each\)/i);

  // 53 vs 48 out of 100 with 41 discordant snaps -> within luck
  const pClose = Array.from({ length: 100 }, (_, i) => i < 53);
  const cClose = Array.from({ length: 100 }, (_, i) => i >= 23 && i < 71);
  const vClose = compareMatchup(makeSummary(53, 100, pClose), makeSummary(48, 100, cClose));
  assert.equal(vClose.winner, "tie");
  assert.equal(vClose.tooClose, true);
  assert.match(vClose.summary, /too close to call/i);

  // 68 vs 40 out of 100 -> clear player edge
  const pWin = Array.from({ length: 100 }, (_, i) => i < 68);
  const cLose = Array.from({ length: 100 }, (_, i) => i < 40);
  const vWin = compareMatchup(makeSummary(68, 100, pWin), makeSummary(40, 100, cLose));
  assert.equal(vWin.winner, "player");
  assert.equal(vWin.tooClose, false);
  assert.match(vWin.summary, /Your play had the edge/i);

  // 38 vs 66 out of 100 -> clear coach edge, player's number FIRST (38 to 66)
  const pLose = Array.from({ length: 100 }, (_, i) => i < 38);
  const cWin = Array.from({ length: 100 }, (_, i) => i < 66);
  const vCoach = compareMatchup(makeSummary(38, 100, pLose), makeSummary(66, 100, cWin));
  assert.equal(vCoach.winner, "coach");
  assert.equal(vCoach.tooClose, false);
  assert.match(vCoach.summary, /coach's call had the edge/i);
  assert.match(vCoach.summary, /\(38 to 66\)/);
  assert.match(vCoach.summary, /28 to 0/);

  // Illegal player play never says "within luck"
  const illegalPlayer = { ...makeSummary(0, 100, Array(100).fill(false)), legal: false, penalties: 100 };
  const cFew = makeSummary(4, 100, Array.from({ length: 100 }, (_, i) => i < 4));
  const vIllegal = compareMatchup(illegalPlayer, cFew);
  assert.match(vIllegal.summary, /flag on every snap \(0 to 4\)/i);

  // B4: Non-TD plays at los=99 never round gain up to +1.0 yds (los + yards must stay < 100).
  const atOne = situationById("sb49-at-the-one");
  for (const seed of comparisonSeeds(60)) {
    const out = runSandboxPlay(atOne.coach.play, { ...situationRunOptions(atOne, seed), recordTape: false });
    if (out.result && !out.result.td) {
      assert.ok(atOne.los + out.result.yards < 100, `seed ${seed}: non-TD rounded to goal line (${out.result.yards})`);
    }
  }
});

test("compare-svg draws routes above turf stripes/end zone, separates same-color teams, and meets WCAG AA chip contrast", () => {
  const prevDoc = globalThis.document;
  function makeNode(tag) {
    return {
      tag,
      attrs: {},
      children: [],
      textContent: "",
      setAttribute(k, v) { this.attrs[k] = String(v); },
      getAttribute(k) { return this.attrs[k]; },
      appendChild(c) { this.children.push(c); return c; },
    };
  }
  globalThis.document = { createElementNS: (_ns, tag) => makeNode(tag) };
  try {
    const relLum = (hex) => {
      const n = parseInt(hex.slice(1), 16);
      const [r, g, b] = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => {
        const s = v / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const cr = (a, b) => {
      const [hi, lo] = [relLum(a), relLum(b)].sort((x, y) => y - x);
      return (hi + 0.05) / (lo + 0.05);
    };

    for (const sit of REAL_SITUATIONS) {
      for (const code of [sit.offense, sit.defense]) {
        const chip = renderTeamChipSvg(code, teamByCode(code));
        const bg = chip.children.find((c) => c.tag === "rect").attrs.fill;
        const fg = chip.children.find((c) => c.tag === "text").attrs.fill;
        assert.ok(cr(bg, fg) >= 4.5, `${code} chip contrast ${cr(bg, fg).toFixed(2)} < 4.5 (${fg} on ${bg})`);
      }

      const state = createSandboxPlay(sit.coach.play, { ...situationRunOptions(sit, 701), noFlags: true });
      const svg = renderPlayFieldSvg({
        spec: sit.coach.play,
        shellDefense: state.defense.map((d) => ({ x: d.x, y: d.y, pos: d.pos, role: d.role })),
        los: sit.los,
        togo: sit.togo,
        ballX: sit.ballX,
        offenseTeam: teamByCode(sit.offense),
        defenseTeam: teamByCode(sit.defense),
      });
      const routeIdx = svg.children.findIndex((c) => c.attrs["data-routes-layer"] === "true");
      assert.ok(routeIdx > 0, `${sit.id}: missing routes layer`);
      // No background stripe or end-zone rect may be painted after the routes layer (only OL 10x10 squares appear later).
      for (let i = routeIdx + 1; i < svg.children.length; i++) {
        const c = svg.children[i];
        if (c.tag === "rect") {
          assert.ok(Number(c.attrs.width) <= 12, `${sit.id}: large rect painted over routes layer (width=${c.attrs.width})`);
        }
      }
      if (sit.id === "sb49-at-the-one" || sit.id === "sb58-tom-and-jerry") {
        const circles = svg.children.filter((c) => c.tag === "circle");
        const fills = new Set(circles.map((c) => c.attrs.fill));
        assert.ok(fills.has("#f8fafc"), `${sit.id}: expected contrasting away-white defense tokens`);
        assert.ok(fills.size >= 2, `${sit.id}: offense and defense tokens share the same color`);
      }
    }
  } finally {
    globalThis.document = prevDoc;
  }
});

test("end-zone trick pass catches (Philly Special) classify as complete passes and log the throw", () => {
  const sit = situationById("sb52-philly-special");
  const seeds = comparisonSeeds(40);
  let tds = 0;
  for (const seed of seeds) {
    const out = runSandboxPlay(sit.coach.play, { ...situationRunOptions(sit, seed), recordTape: false });
    if (out.result?.td) {
      tds++;
      assert.equal(out.result.kind, "complete", `seed ${seed}: expected complete, got ${out.result.kind}`);
      assert.match(out.result.note, /throws to QB/, `seed ${seed}: missing throw log in ${out.result.note}`);
    }
  }
  assert.ok(tds > 0, "expected at least one Philly Special touchdown catch");
});

test("runSituationMatchup runs both plays on identical seeds and defense deterministically", () => {
  const sit = situationById("sb58-tom-and-jerry");
  const playerPlay = starterPlays()[0];
  assert.equal(COMPARISON_SNAPS, 100);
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
  assert.ok(a.verdict && typeof a.verdict.summary === "string" && ["player", "coach", "tie"].includes(a.verdict.winner));
});

test("primary-source historical personnel, clocks, and play fidelity match verified game records", () => {
  // Philly Special: 12 personnel (#9, #30, #88, #86, #82, #17 — no #13 Agholor), Foles uncovered at snap and primary target
  const philly = situationById("sb52-philly-special");
  assert.equal(philly.coach.play.personnel, "12");
  const phillyNums = new Set(philly.coach.play.players.filter((p) => p.pos !== "OL").map((p) => p.num));
  for (const num of [9, 30, 88, 86, 82, 17]) assert.ok(phillyNums.has(num), `Philly Special missing #${num}`);
  assert.equal(phillyNums.has(13), false, "Philly Special should not include #13 Agholor");
  const phillyState = createSandboxPlay(philly.coach.play, situationRunOptions(philly, 701));
  const folesManDefenders = phillyState.defense.filter((d) => d.ai?.assign?.t === "man" && d.ai?.assign?.targetId === "p5");
  assert.equal(folesManDefenders.length, 0, "Foles lined up behind RT should not draw pre-snap man coverage");
  let folesTargets = 0, phillyThrows = 0;
  for (const s of comparisonSeeds(40)) {
    const out = runSandboxPlay(philly.coach.play, { ...situationRunOptions(philly, s), recordTape: false });
    if (out.throwInfo) {
      phillyThrows++;
      if (out.throwInfo.targetId === "p5") folesTargets++;
    }
  }
  assert.ok(phillyThrows > 0 && folesTargets / phillyThrows >= 0.75, `expected Foles to get >=75% of Philly Special throws, got ${folesTargets}/${phillyThrows}`);

  // Tom & Jerry: Tiger 12 with RB #1 Jerick McKinnon
  const tj = situationById("sb58-tom-and-jerry");
  assert.equal(tj.coach.play.personnel, "12");
  const tjRb = tj.coach.play.players.find((p) => p.pos === "RB");
  assert.equal(tjRb?.num, 1, "Tom & Jerry RB must be #1 Jerick McKinnon");

  // 70 Chip: 10:10 Q4, "I-Left Tight Wing 70 Chip", 3-TE heavy (23 personnel: #85, #88, #86, #39, #44)
  const chip = situationById("sb17-70-chip");
  assert.equal(chip.clock, "10:10");
  assert.equal(chip.coach.callName, "I-Left Tight Wing 70 Chip");
  const chipSkill = chip.coach.play.players.filter((p) => p.pos !== "OL");
  assert.equal(chipSkill.filter((p) => p.pos === "TE").length, 3, "70 Chip should align 3 tight ends");
  const chipNums = new Set(chipSkill.map((p) => p.num));
  for (const num of [7, 44, 39, 85, 86, 88]) assert.ok(chipNums.has(num), `70 Chip missing #${num}`);

  // SB34 One Yard Short: Kevin Dyson (#87, p10) is clearly the primary target
  const sb34 = situationById("sb34-one-yard-short");
  const counts = {};
  let sb34Throws = 0;
  for (const s of comparisonSeeds(60)) {
    const out = runSandboxPlay(sb34.coach.play, { ...situationRunOptions(sb34, s), recordTape: false });
    if (out.throwInfo?.targetId) {
      sb34Throws++;
      counts[out.throwInfo.targetId] = (counts[out.throwInfo.targetId] || 0) + 1;
    }
  }
  assert.ok((counts.p10 || 0) / sb34Throws >= 0.45, `expected Dyson (p10) >=45% of SB34 throws, got ${JSON.stringify(counts)}`);
});

test("short-yardage defense gives realistic NFL rates: QB Sneak beats blank run and Smash does not dominate at the 1", () => {
  const seeds = comparisonSeeds(100);
  const blank = createBlankPlay({ name: "Blank 22 UC Run", personnel: "22", snapKind: "under" });
  blank.playType = "run";
  const uiBlank = createBlankPlay({ name: "UI Blank 22 UC Run", personnel: "22", snapKind: "gun" });
  uiBlank.playType = "run";
  matchPlayType(uiBlank);
  uiBlank.ballGraph.snapKind = "under";
  uiBlank.players.find((p) => p.pos === "QB").align = { dx: 0, dy: -1, onLos: false };
  const qbSneak = createBlankPlay({ name: "QB Sneak", personnel: "22", snapKind: "under" });
  qbSneak.playType = "run";
  matchPlayType(qbSneak);
  const qb = qbSneak.players.find((p) => p.pos === "QB");
  giveBall(qbSneak, qb);
  qbSneak.assignments[qb.id] = { role: "runner", run: { pts: [{ dx: 0, dy: 2.5 }] } };

  const winRate = (sit, play) => {
    let w = 0;
    for (const s of seeds) {
      const out = runSandboxPlay(play, { ...situationRunOptions(sit, s), recordTape: false });
      if (judgeSituationPlay(sit, out.result).won) w++;
    }
    return w;
  };

  for (const id of ["sb49-at-the-one", "sb52-philly-special", "sb17-70-chip", "2020-div-henne-4th-and-1", "sb56-4th-and-1"]) {
    const sit = situationById(id);
    const sneakPct = winRate(sit, qbSneak);
    const blankPct = winRate(sit, blank);
    const uiBlankPct = winRate(sit, uiBlank);
    assert.ok(sneakPct >= 60 && sneakPct <= 88, `${id}: QB Sneak ${sneakPct}% outside realistic 60..88%`);
    assert.ok(blankPct <= 50, `${id}: Blank 22 UC Run ${blankPct}% too high`);
    assert.ok(uiBlankPct <= 55, `${id}: UI Blank 22 UC Run ${uiBlankPct}% too high`);
    assert.ok(sneakPct - blankPct >= 20, `${id}: QB Sneak (${sneakPct}%) must clearly beat Blank Run (${blankPct}%)`);
    assert.ok(sneakPct - uiBlankPct >= 10, `${id}: QB Sneak (${sneakPct}%) must clearly beat UI Blank Run (${uiBlankPct}%)`);
  }

  // Goal-line Smash at sb49 stays realistic (not 81%)
  const smash = starterPlays().find((p) => p.name === "Gun Doubles Smash");
  const smashPct = winRate(situationById("sb49-at-the-one"), smash);
  assert.ok(smashPct <= 60, `Gun Doubles Smash at sb49 ${smashPct}% too high`);

  // Free Lab default runner never activates situationDefense flags
  const freeState = createSandboxPlay(smash, { seed: 701, coverage: "cover1" });
  assert.equal(freeState.situationDefense, false);
  assert.equal(freeState.shortYardage, false);
  assert.equal(freeState.goalLine, false);
});
