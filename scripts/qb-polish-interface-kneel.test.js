// First Person's Kneel button says when a fourth-down kneel gives the ball away.
import test from "node:test";
import assert from "node:assert/strict";
import { SITUATIONS, startSituation } from "../qb/js/sim/situations.js";
import { newSeries, kneel, runoff } from "../qb/js/sim/series.js";
import { createSituationsController } from "../qb/js/app/situations-flow.js";
import { kneelGivesAway } from "../qb/fp/js/hud/tools-model.js";
import { resultTools, toolOf } from "../qb/fp/js/hud/tools-result-model.js";
import { dockTools } from "../qb/fp/js/hud/tools-dock.js";

const spot = (o = {}) => newSeries({ quarter: 4, clock: 70, los: 50, down: 4, togo: 6, us: 24, them: 20, oppTimeouts: 0, ...o });

// The button's words at the line and on the result bar, which must agree.
function words(info) {
  const ctrl = { availableActions: () => info };
  const line = dockTools(ctrl, { phase: "presnap" }).find((t) => t.sit === "kneel");
  const bar = resultTools([info.canKneelOut ? "Kneel · ices it" : "Kneel"], info, "dead")[0].tool;
  assert.deepEqual([bar.sub, bar.tone, bar.title], [line.sub, line.tone, line.title]);
  return line;
}
const offered = (series, canKneelOut = false) => ({ series, kneelOffered: true, canKneelOut });

test("a fourth-down kneel that loses the ball says so at the line and on the result bar", () => {
  const sit = SITUATIONS.find((s) => s.id === "2022-wc-bills-zero-def-to");
  const sitGame = startSituation(sit, { start: { down: 4, togo: 6, clock: 70 } });
  const game = { mode: "situation", situation: sitGame.situation, sitGame, tempo: false, needRunoff: false, recap: null, pendingTwoPt: false };
  const ctrl = createSituationsController({ app: { game, state: { phase: "presnap" } }, flow: {}, prefs: {}, ui: {} });
  const kept = JSON.stringify(sitGame.series);
  const t = words(ctrl.availableActions());
  assert.equal(t.sub, "Loses ball");
  assert.match(t.title, /gives the ball away/);
  assert.equal(t.tone, "", "wording only");
  assert.equal(JSON.stringify(sitGame.series), kept, "the series is untouched");
});

test("Wins it and Burn clock stay where they apply", () => {
  const win = words(offered(spot({ clock: 2 }), true));
  assert.deepEqual([win.sub, win.tone], ["Wins it", "good"]);
  assert.equal(words(offered(spot(), true)).sub, "Wins it");
  for (const down of [1, 2, 3]) assert.equal(words(offered(spot({ down }))).sub, "Burn clock");
  assert.equal(words(offered(spot({ clock: 2, them: 24 }))).sub, "Burn clock", "time runs out on the kneel");
  assert.equal(words(offered(spot({ clock: 20, running: true, them: 24 }))).sub, "Burn clock", "time runs out before the snap");
  assert.equal(words(offered(spot({ clock: 135, running: true }))).sub, "Burn clock", "stops at the two-minute warning");
  assert.equal(toolOf("Kneel").detail, "Burn clock", "a bare label has no down");
});

test("the warning matches what the kneel does", () => {
  let lost = 0, kept = 0;
  for (const quarter of [2, 3, 4]) for (const clock of [1, 2, 3, 30, 41, 90, 130, 200]) for (const running of [false, true]) for (const los of [1, 50]) {
    const s = spot({ quarter, clock, running, los });
    const real = spot({ quarter, clock, running, los });
    const pre = real.running && real.playClock > 2 ? runoff(real, real.playClock - 2) : null;
    if (pre !== "twoMinute" && !real.over) kneel(real);
    const want = !!real.over && real.over.kind !== "clock";
    assert.equal(kneelGivesAway(s), want, JSON.stringify({ quarter, clock, running, los }));
    want ? lost++ : kept++;
  }
  assert.ok(lost > 10 && kept > 10);
});
