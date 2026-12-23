// Builds plays the way somebody pressing every button would, with any mix of
// handoffs, pitches, laterals, reads, play types and drawn paths, and runs each
// one. Whatever a play is, it has to end with a result.
import test from "node:test";
import assert from "node:assert/strict";

import { createRng } from "../qb/js/sim/rng.js";
import { COVERAGES } from "../qb/js/sim/defense.js";
import { clonePlay, createBlankPlay, mirrorPlay, parsePlay, PERSONNEL_PRESETS, serializePlay, starterPlays } from "../playbook/js/sim/schema.js";
import { checkPlayLegality } from "../playbook/js/sim/nfl-rules.js";
import { runSandboxPlay } from "../playbook/js/sim/runner.js";
import { addStep, changeTo, describeBall, holdersOf, lineOf, READS, removeStep, sendTo, setMode, setRead, stepsOf, tidySteps } from "../playbook/js/sim/ball-steps.js";
import { troubleWith } from "../playbook/js/sim/option-check.js";
import { canCarry, matchPlayType, setRpo, tidyReads } from "../playbook/js/app/assign.js";

const PLAYS = 1500;
const COVERAGE_KEYS = Object.keys(COVERAGES);

function randomPlay(seed) {
  const dice = createRng(seed);
  const pick = (list) => list[dice.int(0, list.length - 1)];
  let play = dice.chance(0.3) ? clonePlay(pick(starterPlays())) : createBlankPlay({ personnel: pick(Object.keys(PERSONNEL_PRESETS)), snapKind: pick(["gun", "under", "pistol"]) });
  const men = play.players.filter(canCarry).map((p) => p.id);
  const placeOn = (id) => Math.round(dice.range(0, lineOf(play, id).length - 1) * 100) / 100;
  const steps = () => Object.values(stepsOf(play)).flat();
  const onStep = (list, act) => list.length && act(pick(list));
  const acts = {
    add() {
      const { early, catchers } = holdersOf(play);
      const actorId = pick([...early, ...catchers]);
      const toId = pick(men);
      const atEnd = early.has(actorId) ? 0 : lineOf(play, actorId).length - 1;
      addStep(play, { actorId, toId, at: dice.chance(0.5) ? atEnd : placeOn(actorId), ...(dice.chance(0.2) ? { toAt: placeOn(toId) } : {}) });
    },
    read: () => onStep(stepsOf(play).before.filter((s) => s.actorId === play.ballGraph.snapTo), (s) => setRead(play, s, dice.chance(0.2) ? null : pick(Object.keys(READS)))),
    mode: () => onStep(stepsOf(play).before, (s) => setMode(play, s, pick(["handoff", "pitch"]))),
    to: () => onStep(steps(), (s) => changeTo(play, s, pick(men.filter((id) => id !== s.actorId)))),
    fix: () => onStep(steps(), (s) => sendTo(play, s)),
    mark: () => onStep(steps(), (s) => (dice.chance(0.5) ? (s.at = placeOn(s.actorId)) : (s.toAt = placeOn(s.toId)))),
    remove: () => onStep(steps(), (s) => {
      removeStep(play, s.id);
      matchPlayType(play);
    }),
    type() {
      play.playType = pick(["run", "pass"]);
      matchPlayType(play);
    },
    rpo() {
      const free = men.filter((id) => !holdersOf(play).early.has(id));
      if (play.playType === "run" && free.length) setRpo(play, dice.chance(0.2) ? null : pick(free), dice.chance(0.5));
    },
    draw() {
      const a = play.assignments[pick(men)];
      const pts = Array.from({ length: dice.int(1, 4) }, () => ({ dx: dice.int(-24, 24), dy: dice.int(-7, 18) }));
      if (a?.role === "route") a.route = { releaseDelay: 0, pts: pts.map((pt) => ({ ...pt, pace: 1, action: "run" })) };
      if (a?.role === "runner") a.run = { pts };
    },
    mirror: () => (play = mirrorPlay(play)),
  };
  const often = ["add", "add", "add", "read", "read", "type", ...Object.keys(acts)];
  const did = Array.from({ length: dice.int(1, 7) }, () => {
    const name = pick(often);
    acts[name]();
    tidyReads(play);
    tidySteps(play);
    return name;
  });
  return { play, did };
}

test("Random plays: any play that can be built is saved, described and run to a result", () => {
  const kinds = {};
  for (let seed = 1; seed <= PLAYS; seed++) {
    let name = `play ${seed}`;
    try {
      const { play, did } = randomPlay(seed);
      name = `play ${seed} (${did.join(", ")}): ${describeBall(play)}`;
      const spec = parsePlay(serializePlay(play));
      for (const step of Object.values(stepsOf(spec)).flat()) troubleWith(spec, step);
      const { legal } = checkPlayLegality(spec);
      for (const coverage of [COVERAGE_KEYS[seed % COVERAGE_KEYS.length], COVERAGE_KEYS[(seed * 5 + 3) % COVERAGE_KEYS.length]]) {
        const run = runSandboxPlay(spec, { seed, coverage, noFlags: !legal || seed % 2 === 0 });
        assert.ok(run.result && Number.isFinite(run.result.yards), "it has no result");
        assert.doesNotMatch(run.result.note || "", /^Whistle/, "it never ended by itself");
        assert.ok([...run.offense, ...run.defense].every((p) => Number.isFinite(p.x + p.y)), "somebody is nowhere");
        kinds[run.result.kind] = (kinds[run.result.kind] || 0) + 1;
      }
    } catch (err) {
      err.message = `${name}: ${err.message}`;
      throw err;
    }
  }
  for (const kind of ["complete", "incomplete", "run", "sack", "fumble", "penalty"]) assert.ok(kinds[kind] > 0, `${kind}: ${JSON.stringify(kinds)}`);
});
