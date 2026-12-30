// The sideline card's words for the opponent's drive and takeover.
import test from "node:test";
import assert from "node:assert/strict";
import { sidelineModel } from "../qb/fp/js/scoreboard/sideline-model.js";
import { applyPlay, applyTry, kickFieldGoal, fieldGoal } from "../qb/js/sim/series.js";
import { advancePossession } from "../qb/js/sim/situations.js";
import { createRng } from "../qb/js/sim/rng.js";
import { ID, gameOf, appOf } from "./qb-scoreboard/dom.mjs";

const yes = { chance: () => true }, no = { chance: () => false };
const setup = (start = {}) => {
  const g = gameOf(ID, { quarter: 4, clock: 800, us: 14, them: 24, los: 25, down: 1, togo: 10, timeouts: 3, oppTimeouts: 3, ...start });
  return { g, s: g.sitGame.series, app: appOf(g) };
};
const model = (t, kind) => sidelineModel({ kind, tag: "", lines: [] }, t.app);

function kickedOff() {
  const t = setup();
  applyPlay(t.s, { kind: "complete", yards: 75, td: true }, { playTime: 10 });
  applyTry(t.s, "pat", yes);
  t.g.recap = advancePossession(t.g.sitGame, createRng("t0"), {});
  Object.assign(t.g.recap.opponentDrive, { outcome: "td", startSpot: 23, plays: 12, yards: 77, timeUsed: 266, points: 7, ourTimeoutsUsed: 0, note: "Touchdown (PAT good)" });
  return t;
}

test("an opponent touchdown after a kickoff says where the drive began", () => {
  const t = kickedOff();
  for (const touchback of [false, true]) {
    t.g.recap.kickoff = { ...t.g.recap.kickoff, touchback };
    const d = model(t, "opp").drives[1];
    assert.equal(d.title, "Touchdown");
    assert.equal(d.detail, "From their 23 · Extra point good");
  }
  Object.assign(t.g.recap.opponentDrive, { startSpot: 60, yards: 40 });
  assert.equal(model(t, "opp").drives[1].detail, "From your 40 · Extra point good");
});

test("where the opponent takes over names the side of the field", () => {
  const t = setup({ los: 70 });
  const fg = fieldGoal(t.s);
  const good = kickFieldGoal(t.s, no);
  t.g.specialResult = { kind: "fg", good, dist: fg.dist, prob: fg.p, note: t.s.over.note };
  const at = (oppSpot) => { t.s.over.oppSpot = oppSpot; return model(t, "fg").next; };
  assert.deepEqual([at(58).spot, at(58).los], ["YOUR 42", 42]);
  assert.equal(at(37).spot, "THEIR 37");
  assert.equal(at(50).spot, "50");
});
