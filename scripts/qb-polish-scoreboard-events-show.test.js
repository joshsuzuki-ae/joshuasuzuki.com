// Which moment the stadium board shows, and when its intro runs.
import test from "node:test";
import assert from "node:assert/strict";
import { createEvents, INTRO_STEPS, STEP_MS } from "../qb/fp/js/scoreboard/events.js";
import { EVENT_KINDS, eventFor, eventOf } from "../qb/fp/js/scoreboard/events-model.js";
import { situationBoard, dailyBoard, createBoardFeed, saidBoard } from "../qb/fp/js/scoreboard/content.js";
import { createScoreboard } from "../qb/fp/js/scoreboard/index.js";
import { applyPlay, applyTry, kickFieldGoal, punt, newSeries } from "../qb/js/sim/series.js";
import { liveBoard } from "../qb/js/gameday/scoreboard.js";
import { FakeEl, ID, gameOf, themeOf, appOf } from "./qb-scoreboard/dom.mjs";

const TD = { kind: "complete", yards: 99, td: true };
const INC = { kind: "incomplete", yards: 0 };
const INT = { kind: "int", yards: 0, turnover: true };
const dice = (v) => ({ chance: () => v, gauss: (m) => m, int: (a) => a });

function at(start = {}, result = null) {
  const g = gameOf(ID, { quarter: 4, clock: 300, los: 70, togo: 10, down: 1, us: 14, them: 10, ...start });
  if (result) applyPlay(g.sitGame.series, result, { playTime: 5 });
  return g;
}
const tried = (kind, good) => { const g = at({}, TD); applyTry(g.sitGame.series, kind, dice(good)); return g; };
const kicked = (good) => { const g = at(); kickFieldGoal(g.sitGame.series, dice(good)); return g; };
const eventIn = (g) => eventOf(g, situationBoard(g).live.teams);

function rig(g, still = false) {
  const clock = { ms: 1000 };
  const ev = createEvents({ now: () => clock.ms, still: () => still });
  const app = appOf(g), feed = createBoardFeed();
  return { clock, ev, app, feed, show: () => ev.show(feed(app, null), app) };
}

test("each end of a drive gets its own treatment", () => {
  const cases = [
    [at({}, TD), "td", "score", "TOUCHDOWN", true],
    [at({}, { ...INT, pick6: true }), "pick6", "score", "PICK SIX", false],
    [kicked(true), "fg", "kick", "47-YD FIELD GOAL", true],
    [kicked(false), "fgMiss", "kick", "47-YD FIELD GOAL", false],
    [tried("pat", true), "patGood", "kick", "EXTRA POINT", true],
    [tried("pat", false), "patMissed", "kick", "EXTRA POINT", false],
    [tried("two", true), "twoGood", "kick", "TWO-POINT TRY", true],
    [tried("two", false), "twoFailed", "kick", "TWO-POINT TRY", false],
    [at({}, INT), "int", "steal", "INTERCEPTION", false],
    [at({}, { kind: "sack", yards: -4, turnover: true }), "fumble", "steal", "FUMBLE LOST", false],
    [at({ down: 4 }, INC), "downs", "steal", "TURNOVER ON DOWNS", false],
    [at({ los: 3 }, { kind: "sack", yards: -5 }), "safety", "steal", "SAFETY", false],
    [at({ quarter: 2, clock: 3 }, INC), "halftime", "close", "HALFTIME", null],
    [at({ clock: 3 }, INC), "final", "close", "FINAL", null],
  ];
  assert.deepEqual(cases.map((c) => c[1]).sort(), [...EVENT_KINDS].sort());
  for (const [g, ...want] of cases) {
    const e = eventIn(g);
    assert.deepEqual([e.kind, e.family, e.title, e.good], want);
    assert.equal(e.t, 1);
    assert.ok(e.key);
  }
});

test("the words name the right team and distance", () => {
  const g = at({}, TD), [us, them] = situationBoard(g).live.teams;
  assert.deepEqual([eventIn(g).side, eventIn(g).line, eventIn(g).short], [0, `${us.name} · 30 YD`, "30 YD"]);
  const six = eventIn(at({}, { ...INT, pick6: true }));
  assert.equal(six.side, 1, "a pick six is the defense's score");
  assert.ok(six.line.startsWith(them.name));
  const pick = eventIn(at({}, INT));
  assert.deepEqual([pick.side, pick.line, pick.short], [1, `${them.name} BALL`, `${them.abbr} BALL`]);
  assert.equal(eventIn(at({ los: 3 }, { kind: "sack", yards: -5 })).line, `${them.name} +2`);
  const fg = kicked(true);
  fg.specialResult = { kind: "fg", good: true, dist: 52 };
  assert.equal(eventIn(fg).title, "52-YD FIELD GOAL");
  assert.equal(eventIn(tried("two", false)).mark, "two");
  assert.equal(eventIn(at({ clock: 3 }, INC)).line, `${us.abbr} WINS`);
  assert.equal(eventIn(at({ clock: 3, us: 3 }, INC)).line, `${them.abbr} WINS`);
  assert.equal(eventIn(at({ quarter: 2, clock: 3 }, INC)).line, `${us.abbr} +4`);
  assert.deepEqual([eventIn(at({ clock: 3, us: 10 }, INC)).side, eventIn(at({ clock: 3, us: 10 }, INC)).line], [-1, "TIED"]);
  const over = at();
  Object.assign(over.sitGame, { series: null, over: {}, quarter: 4, clock: 0, us: 24, them: 21 });
  assert.equal(eventIn(over).kind, "final");
  over.sitGame.quarter = 2;
  assert.equal(eventIn(over).kind, "halftime", "a drill that ends at the half");
});

test("ordinary play, first downs, punts, a try under way and the Daily keep the usual board", () => {
  const punted = at({ los: 30 });
  punt(punted.sitGame.series, dice(false));
  const going = at({}, TD);
  going.pendingTwoPt = true;
  for (const g of [at(), at({ los: 40 }, { kind: "complete", yards: 15 }), punted, going]) {
    const r = rig(g), b = r.feed(r.app, null);
    assert.equal(r.ev.show(b, r.app), b);
    assert.equal(r.ev.show(b, r.app), b);
  }
  const g = at({}, TD), b = situationBoard(g);
  const ev = createEvents({ still: () => true });
  assert.equal(ev.show(null, appOf(g)), null);
  assert.equal(ev.show(b, undefined), b);
  assert.equal(ev.show(b, { game: { mode: "situation" } }), b);
  const daily = { game: { mode: "daily" }, state: { phase: "live", t: 3 } };
  assert.equal(ev.show(b, daily), b);
  const d = dailyBoard({ us: 7, them: 3, quarter: "Q2", clock: "1:00" }, { down: 1, togo: 10, los: 30 }, themeOf(g));
  assert.equal(ev.show(d, daily), d);
  const preview = { situation: g.situation, road: g.road, sitGame: g.sitGame };
  const pre = saidBoard(preview, null, "TOUCHDOWN");
  assert.equal(ev.said(pre, preview, "TOUCHDOWN"), pre);
  assert.equal(ev.show(pre, { game: preview }), pre);
  assert.equal(eventFor("punt", b.live.teams), null);
  assert.equal(eventFor("toString", b.live.teams), null);
});

test("dressing a board leaves its facts alone", () => {
  const g = tried("two", false), r = rig(g);
  const b = r.feed(r.app, null), out = r.show();
  const { event, ...rest } = out.live;
  assert.deepEqual(rest, b.live);
  assert.deepEqual([out.top, out.main, out.sub], [b.top, b.main, b.sub]);
  assert.equal(b.live.event, undefined, "the feed's own board is untouched");
  assert.ok(out.key.includes(event.key));
});

test("the intro steps for about a second, then holds", () => {
  assert.ok(INTRO_STEPS * STEP_MS >= 600 && INTRO_STEPS * STEP_MS <= 1500);
  assert.ok(1000 / STEP_MS <= 12.5);
  const r = rig(at({}, TD));
  const first = r.show();
  assert.ok(first.live.event.t < 0.2);
  r.clock.ms += STEP_MS / 2;
  assert.equal(r.show(), first, "the same board between steps");
  const keys = new Set([first.key]);
  let t = first.live.event.t;
  for (let i = 1; i <= INTRO_STEPS; i++) {
    r.clock.ms += STEP_MS;
    const b = r.show();
    assert.ok(b.live.event.t > t);
    t = b.live.event.t;
    keys.add(b.key);
  }
  assert.equal(keys.size, INTRO_STEPS + 1);
  assert.equal(t, 1);
  const held = r.show();
  r.app.loopReplay = {};
  for (let i = 0; i < 20; i++) { r.clock.ms += 5000; assert.equal(r.show(), held); }
});

test("a moment opens once in a drive", () => {
  const g = at({}, TD), r = rig(g);
  r.show();
  r.clock.ms += 5000;
  r.show();
  // The same moment on another board, as on the sideline or after a gap.
  const again = saidBoard(g, r.app.theme, "TOUCHDOWN");
  assert.equal(r.ev.show(again, r.app).live.event.t, 1);
  r.ev.show(null, r.app);
  assert.equal(r.show().live.event.t, 1);
  // The next moment of that drive opens, and so does the next drive's.
  applyTry(g.sitGame.series, "pat", dice(true));
  assert.ok(r.show().live.event.t < 1);
  g.sitGame.series = newSeries({ quarter: 4, clock: 200, los: 80, us: 21, them: 10, tryChoice: true });
  assert.equal(r.show().live.event, undefined);
  applyPlay(g.sitGame.series, TD, { playTime: 5 });
  assert.ok(r.show().live.event.t < 1);

  const h = rig(at({ quarter: 2, clock: 3 }, INC));
  h.show();
  h.clock.ms += 5000;
  h.show();
  Object.assign(h.app.game.sitGame, { series: null, over: {}, quarter: 2, clock: 0, us: 14, them: 10 });
  assert.equal(h.show().live.event.t, 1, "the whistle after halftime doesn't open it again");
});

test("a board rebuilt during the intro carries on with it", () => {
  const g = kicked(true), r = rig(g);
  r.show();
  r.clock.ms += STEP_MS * 4;
  const mid = r.show().live.event.t;
  const side = r.ev.show(saidBoard(g, r.app.theme, "47-YD FG GOOD"), r.app);
  assert.equal(side.live.event.t, mid);
  r.clock.ms += 5000;
  assert.equal(r.ev.show(r.feed(r.app, null), r.app).live.event.t, 1);
});

test("reduced motion, a teach tape and a paused picture show the settled frame", () => {
  assert.equal(rig(at({}, TD), true).show().live.event.t, 1);
  for (const k of ["replay", "paused"]) {
    const r = rig(at({}, TD));
    r.app[k] = k === "replay" ? {} : true;
    assert.equal(r.show().live.event.t, 1, k);
  }
  const asked = [];
  globalThis.matchMedia = (q) => { asked.push(q); return { matches: true }; };
  try {
    const g = at({}, TD);
    assert.equal(createEvents().show(situationBoard(g), appOf(g)).live.event.t, 1);
    assert.deepEqual(asked, ["(prefers-reduced-motion: reduce)"]);
  } finally { delete globalThis.matchMedia; }
});

test("nothing shows until the series has the result, on the field or the sideline", () => {
  const g = at(), app = appOf(g), el = () => new FakeEl("div");
  const sb = createScoreboard({ app, stage: el(), bar: el(), bug: el(), clock: el(), banner: el(), card: el() });
  // The play is dead and held for the whistle; the series has yet to hear.
  Object.assign(app.state, { phase: "dead", t: 4, result: { ...TD, t: 4 } });
  app.postPlay = {};
  assert.equal(sb.board().live.event, undefined);
  app.postPlay = null;
  applyPlay(g.sitGame.series, TD, { playTime: 5 });
  app.lastEntry = {};
  assert.equal(sb.board().live.event.kind, "td");
  applyTry(g.sitGame.series, "pat", dice(true));
  app.sideline = { board: sb.said(g, "EXTRA POINT GOOD") };
  assert.equal(sb.sideline(() => null).live.event.kind, "patGood");
  assert.equal(liveBoard(app.sideline.board.live).live.event, undefined);
});
