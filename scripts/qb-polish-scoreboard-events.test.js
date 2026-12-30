// What the stadium board shows in First Person.
import test from "node:test";
import assert from "node:assert/strict";
import { dailySpot } from "../qb/fp/js/scoreboard/spot.js";
import { seriesShown, situationBoard, dailyBoard, createBoardFeed, saidBoard } from "../qb/fp/js/scoreboard/content.js";
import { applyPlay, clockText, spotText, downText } from "../qb/js/sim/series.js";
import { SITUATIONS } from "../qb/js/sim/situations.js";
import { resolveTheme, teamByCode } from "../qb/js/render/teams.js";
import { situationScorebug } from "../qb/js/ui/situations-ui.js";
import { ID, gameOf, themeOf, appOf } from "./qb-scoreboard/dom.mjs";

// ------------------------------------------------------------ content

test("the board lists the player's team first, home or away, as the score bug does", () => {
  for (const sit of SITUATIONS) {
    const g = gameOf(sit.id), theme = themeOf(g), ser = g.sitGame.series;
    const b = situationBoard(g, theme), parts = situationScorebug(g, theme);
    const [a, z] = b.live.teams;
    assert.equal(a.abbr + a.points, parts[0].textContent, sit.id);
    assert.equal(z.abbr + z.points, parts[1].textContent, sit.id);
    assert.equal(a.primary, parts[0].style.getPropertyValue("--tc"));
    assert.equal(`${b.live.quarter} ${b.live.clock}`, parts[2].textContent);
    assert.equal(b.live.down, parts[3].textContent.toUpperCase());
    assert.equal(b.live.spot, parts[4].textContent);
    assert.deepEqual([a.timeouts, z.timeouts, a.ball, z.ball], [ser.timeouts, ser.oppTimeouts, true, false]);
    // A menu preview has no mode and may be handed another game's theme.
    const other = resolveTheme({ team: "GB", opponent: "CHI", road: g.road });
    const pre = saidBoard({ situation: sit, road: g.road, sitGame: { series: sit.start } }, other, `${downText(ser)} · ${spotText(ser.los)}`);
    assert.equal(pre.live.teams[0].primary, teamByCode(sit.offense).primary);
    assert.equal(pre.live.news, "");
  }
});

test("the board's headlines follow the drive", () => {
  const at = (start, result) => { const g = gameOf(ID, { quarter: 4, clock: 200, los: 40, ...start }); applyPlay(g.sitGame.series, result, { playTime: 5 }); return g; };
  const td = at({ los: 95 }, { kind: "complete", yards: 5, td: true });
  assert.equal(situationBoard(td).live.news, "TOUCHDOWN");
  td.pendingTwoPt = true;
  assert.equal(situationBoard(td, null, { elapsed: 3 }).live.news, "2-PT TRY");
  assert.equal(situationBoard(td, null, { elapsed: 3 }).live.clock, clockText(td.sitGame.series.clock), "a try is untimed");
  const pick = situationBoard(at({}, { kind: "int", yards: 0 })).live;
  assert.deepEqual([pick.news, pick.tone, pick.down, pick.teams[0].ball, pick.teams[1].ball], ["INTERCEPTION", "bad", "", false, true]);
  assert.equal(situationBoard(at({ down: 4 }, { kind: "incomplete", yards: 0 })).live.news, "TURNOVER ON DOWNS");
  assert.equal(situationBoard(at({ clock: 3 }, { kind: "incomplete", yards: 0 })).live.news, "FINAL");
  assert.equal(situationBoard(at({ quarter: 2, clock: 3 }, { kind: "incomplete", yards: 0 })).live.news, "HALFTIME");
  const over = gameOf();
  Object.assign(over.sitGame, { series: null, over: {}, quarter: 2, clock: 0, us: 24, them: 21 });
  assert.ok(seriesShown(over));
  const fin = situationBoard(over);
  assert.deepEqual([fin.main, fin.sub], ["24 – 21", "FINAL"]);
  assert.equal(situationBoard({}), null);
});

test("a sideline line is a headline unless it only gives the down and spot", () => {
  const g = gameOf(), ser = g.sitGame.series;
  const plain = saidBoard(g, null, `${downText(ser).toUpperCase()} · ${spotText(ser.los)}`);
  assert.equal(plain.live.news, "");
  assert.equal(plain.live.los, ser.los);
  assert.deepEqual(["42-YD FG GOOD", "57-YD FG MISSED", "EXTRA POINT MISSED", "ONSIDE RECOVERED · OWN 45"].map((s) => saidBoard(g, null, s).live.tone), ["good", "bad", "bad", "good"]);
  assert.equal(saidBoard(g, null, "42-YD FG GOOD").sub, "42-YD FG GOOD");
});

test("a Daily snap's board carries its score, clock and spot", () => {
  const theme = resolveTheme({ team: "PIT", opponent: "TEN", road: true });
  const sc = { us: 10, them: 13, quarter: "Q4", clock: "2:32" };
  const b = dailyBoard(sc, { down: 3, togo: 9, los: 24 }, theme);
  assert.deepEqual(b.live.teams.map((t) => [t.abbr, t.points]), [["PIT", 10], ["TEN", 13]]);
  assert.deepEqual([b.top, b.main, b.sub], ["Q4 · 2:32", "10 – 13", `3RD & 9 · ${dailySpot(24)}`]);
  assert.equal(dailyBoard(sc, { down: 1, togo: 6, los: 94 }, theme).live.down, "1ST & GOAL");
  assert.equal(dailyBoard({}, { down: 1, togo: 10, los: 25 }, theme), null, "no score, no live board");
});

test("the feed builds a board only when something shown changes", () => {
  const app = appOf(), ser = app.game.sitGame.series, feed = createBoardFeed();
  ser.clock = 300;
  const a = feed(app, 1.2);
  assert.equal(feed(app, 1.7), a, "same second");
  const b = feed(app, 2.1);
  assert.notEqual(b.key, a.key);
  ser.timeouts = 1;
  assert.equal(feed(app, 2.1).live.teams[0].timeouts, 1);
  const side = saidBoard(app.game, app.theme, "40-YD FG GOOD");
  app.sideline = { board: side };
  assert.equal(feed(app, null), side);
  assert.equal(feed({}, null), null);
  const daily = { game: { mode: "daily" }, theme: app.theme, scenario: { us: 0, them: 0, quarter: "Q1", clock: "9:00" }, state: { down: 1, togo: 10, los: 30 } };
  const d = feed(daily, null);
  assert.equal(feed(daily, null), d);
  daily.state.los = 25;
  assert.equal(feed(daily, null).live.spot, dailySpot(25));
});
