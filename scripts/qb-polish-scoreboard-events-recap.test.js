// What the stadium board tells on the sideline between drives, and how an
// intro fits before the cut to the replay.
import test from "node:test";
import assert from "node:assert/strict";
import { createEvents, INTRO_STEPS, STEP_MS } from "../qb/fp/js/scoreboard/events.js";
import { theirEvent, recapEvent } from "../qb/fp/js/scoreboard/events-model.js";
import { situationBoard, saidBoard } from "../qb/fp/js/scoreboard/content.js";
import { createScoreboard } from "../qb/fp/js/scoreboard/index.js";
import { applyPlay } from "../qb/js/sim/series.js";
import { advancePossession } from "../qb/js/sim/situations.js";
import { createRng } from "../qb/js/sim/rng.js";
import { FakeEl, ID, gameOf, appOf } from "./qb-scoreboard/dom.mjs";

const TD = { kind: "complete", yards: 99, td: true };
const INT = { kind: "int", yards: 0, turnover: true };

// A game whose opponent has just had the ball.
function between(outcome = "punt", kind = "opp") {
  const g = gameOf(ID, { quarter: 4, clock: 800, los: 60, togo: 10, down: 1, us: 14, them: 20 });
  applyPlay(g.sitGame.series, INT, { playTime: 5 });
  g.recap = advancePossession(g.sitGame, createRng("recap"));
  assert.equal(g.recap.kind, "nextPossession");
  g.recap = { ...g.recap, opponentDrive: { ...g.recap.opponentDrive, outcome, points: outcome === "td" ? 7 : 0, plays: 3 } };
  const app = appOf(g);
  app.sideline = { kind, board: saidBoard(g, app.theme, "") };
  return { g, app, board: app.sideline.board };
}

function rig(still = false) {
  const clock = { ms: 1000 };
  return { clock, ev: createEvents({ now: () => clock.ms, still: () => still }) };
}

const teams = situationBoard(gameOf()).live.teams;

test("the opponent's scores wear their colors and a stop is the player's", () => {
  const [us, them] = teams;
  for (const [outcome, points, title] of [["td", 7, "TOUCHDOWN"], ["fg", 3, "FIELD GOAL"]]) {
    const e = theirEvent({ outcome, points, plays: 8 }, teams);
    assert.deepEqual([e.family, e.title, e.side, e.good, e.line, e.short], ["score", title, 1, false, `${them.name} +${points}`, `${them.abbr} +${points}`]);
  }
  for (const outcome of ["fgMiss", "punt", "int", "fumble", "downs", "safety"]) {
    const e = theirEvent({ outcome, points: 0, plays: 6 }, teams), say = outcome === "safety" ? "+2" : "BALL";
    assert.deepEqual([e.family, e.side, e.good, e.line, e.short], ["steal", 0, true, `${us.name} ${say}`, `${us.abbr} ${say}`], outcome);
  }
  assert.equal(theirEvent({ outcome: "punt", plays: 3 }, teams).title, "3-AND-OUT");
  assert.equal(theirEvent({ outcome: "punt", plays: 4 }, teams).title, "PUNT");
  for (const d of [null, { outcome: "clock" }, { outcome: "toString" }]) assert.equal(theirEvent(d, teams), null);
});

test("every way a real drive by the opponent ends has a treatment", () => {
  const seen = new Set();
  for (let i = 0; i < 150; i++) {
    const g = gameOf(ID, { quarter: 4, clock: 880, los: 20 + (i % 60), togo: 10, down: 1, us: 14, them: 20 });
    applyPlay(g.sitGame.series, INT, { playTime: 5 });
    g.recap = advancePossession(g.sitGame, createRng(`r${i}`));
    if (g.recap.kind !== "nextPossession") continue;
    const { outcome } = g.recap.opponentDrive;
    seen.add(outcome);
    assert.equal(recapEvent(g, { kind: "opp" }, teams).kind, `their-${outcome}`);
  }
  assert.ok(seen.size >= 3);
});

test("the recap shows on the sideline only, opens once and leaves with it", () => {
  const { g, app, board } = between("td"), { clock, ev } = rig();
  const first = ev.show(board, app);
  assert.equal(first.live.event.kind, "their-td");
  assert.ok(first.live.event.t < 0.2);
  const { event, ...rest } = first.live;
  assert.deepEqual(rest, board.live, "the facts pass through");
  clock.ms += INTRO_STEPS * STEP_MS;
  const held = ev.show(board, app);
  assert.equal(held.live.event.t, 1);
  clock.ms += 20000;
  assert.equal(ev.show(board, app), held);

  const calm = rig(true).ev;
  assert.equal(calm.show(board, app).live.event.t, 1);

  const el = () => new FakeEl("div");
  const sb = createScoreboard({ app, stage: el(), bar: el(), bug: el(), clock: el(), banner: el(), card: el() });
  assert.equal(sb.sideline(() => null).live.event.kind, "their-td");
  app.sideline = null;
  assert.equal(sb.board().live.event, undefined, "off the sideline the usual board stays");
  g.recap = null;
  assert.equal(sb.board().live.event, undefined);
});

test("other sideline views keep their own board", () => {
  const { g } = between("int");
  assert.equal(recapEvent(g, { kind: "safety" }, teams).kind, "safety");
  assert.equal(recapEvent(g, { kind: "safety" }, teams).good, false);
  const note = "Turned it over on downs.", downs = { ...g, recap: { ...g.recap, prevOver: { kind: "downs", note } } };
  assert.equal(recapEvent(downs, { kind: "opp", lines: [note, "Opponent punted."] }, teams).kind, "downs", "given up on a kneel, straight to the sideline");
  assert.equal(recapEvent(downs, { kind: "opp", lines: ["Opponent punted."] }, teams).kind, "their-int", "already told after the play");
  assert.equal(recapEvent(g, { kind: "onside" }, teams), null);
  assert.equal(recapEvent(g, null, teams), null);
  assert.equal(recapEvent({ ...g, mode: undefined }, { kind: "opp" }, teams), null);
  assert.equal(recapEvent({ ...g, recap: { ...g.recap, halftime: true } }, { kind: "opp" }, teams), null);
  assert.equal(recapEvent({ ...g, recap: { kind: "onsideRecovered", opponentDrive: null } }, { kind: "opp" }, teams), null);
  assert.equal(recapEvent({ ...g, recap: null }, { kind: "opp" }, teams), null);
});

test("an intro settles before the cut to the replay", () => {
  const run = (postPlay) => {
    const g = gameOf(ID, { quarter: 4, clock: 300, los: 70, togo: 10, down: 1, us: 14, them: 10 });
    applyPlay(g.sitGame.series, TD, { playTime: 5 });
    const app = appOf(g), board = situationBoard(g), { clock, ev } = rig();
    app.postPlay = postPlay;
    const t0 = ev.show(board, app).live.event.t;
    let ms = 0;
    while (ev.show(board, app).live.event.t < 1) { clock.ms += STEP_MS; ms += STEP_MS; }
    return { t0, ms };
  };
  const full = INTRO_STEPS * STEP_MS;
  assert.equal(run(null).ms, full);
  assert.equal(run({}).ms, full);
  assert.equal(run({ elapsed: 0, replayAt: 3 }).ms, full);
  const some = run({ elapsed: 0.35, replayAt: 1.35 });
  assert.ok(some.t0 < 1 && some.ms > 0 && some.ms <= 700);
  assert.equal(run({ elapsed: 0.75, replayAt: 1.1 }).t0, 1, "too little time to open");
  assert.equal(run({ elapsed: 0.35, replayAt: 1.6, blocked: true }).t0, 1);
  assert.ok(run({ elapsed: 0.35, replayAt: 1.6, blocked: true, holdForBanner: true }).t0 < 1);
});
