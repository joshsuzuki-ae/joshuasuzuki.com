// The shown game clock and the score bug in less common states.
import test from "node:test";
import assert from "node:assert/strict";
import { outcomeOf } from "../qb/fp/js/scoreboard/news.js";
import { stateParts, stateShown, stateTick, lateOf, CALL_MS } from "../qb/fp/js/scoreboard/states.js";
import { createScoreboard } from "../qb/fp/js/scoreboard/index.js";
import { situationScorebug, updateSituationClockHud } from "../qb/js/ui/situations-ui.js";
import { h } from "../qb/js/ui/dom.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { liveCost, finalCost, sitSnapCost, createLiveClock } from "../qb/fp/js/scoreboard/clock.js";
import { newSeries, applyPlay, applyTry, callTimeout, playDuration, spike, kneel, runoff, SPIKE_SET_TIME } from "../qb/js/sim/series.js";
import { FakeEl, ID, gameOf, appOf, shownSecs } from "./qb-scoreboard/dom.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (f) => fs.readFileSync(path.join(ROOT, f), "utf8");

// ------------------------------------------------------------ clock

test("the shown clock never runs past what the series takes off", () => {
  let was = 0;
  for (let t = 1 / 60; t < 20; t += 1 / 60) {
    const c = liveCost(t);
    assert.ok(c >= was && c - was < 0.05, `smooth at ${t}`);
    assert.ok(c <= finalCost(t) + 1e-9, `not past the series at ${t}`);
    if (t >= 1.5) assert.ok(finalCost(t) - c <= 1 + 1e-9, `within a second at ${t}`);
    was = c;
  }
  assert.equal(liveCost(0), 0);
  assert.equal(finalCost(3.2), playDuration(3.2));
});

test("the clock steps one second at a time from the snap to the applied result", () => {
  for (const start of [600, 300.4, 125.7, 61.02]) {
    for (const end of [1.6, 2.3, 2.5, 3.1, 4.49, 5.5, 7.8]) {
      for (const how of ["post", "tail", "wait", "instant"]) {
        const app = appOf(gameOf(ID, { quarter: 4, clock: start, los: 30 })), s = app.state, ser = app.game.sitGame.series, clock = createLiveClock();
        assert.equal(clock.read(app, s), null, "nothing before the snap");
        let last = shownSecs(ser, null);
        const see = (e) => { const now = shownSecs(ser, e); assert.ok(last - now >= 0 && last - now <= 1, `${how} ${start}/${end}: ${last} to ${now}`); last = now; };
        s.phase = "live";
        for (let t = 0; t <= end; t += 1 / 60) { s.t = t; see(clock.read(app, s)); }
        s.t = end; see(clock.read(app, s));
        s.phase = "dead"; s.result = { kind: how === "tail" ? "incomplete" : "complete", yards: 5 };
        if (how === "post") {
          app.postPlay = { state: s, elapsed: 0, whistleAt: 0.6 };
          for (; app.postPlay.elapsed <= 0.62; app.postPlay.elapsed += 1 / 60) see(clock.read(app, s));
        } else if (how === "tail") {
          s.incompleteTail = { missT: end, duration: 0.9 };
          for (let k = 0; k <= 0.9; k += 1 / 60) { s.t = end + k; see(clock.read(app, s)); }
        } else if (how === "wait") {
          app.gradeWait = { state: s, waited: 0 };
          for (; app.gradeWait.waited <= 0.6; app.gradeWait.waited += 1 / 60) see(clock.read(app, s));
        }
        if (how !== "instant") assert.equal(clock.read(app, s), playDuration(end), "arrives where the series puts it");
        applyPlay(ser, s.result, { playTime: playDuration(end) });
        app.appliedFor = s;
        assert.equal(clock.read(app, s), null);
        see(null);
      }
    }
  }
});

test("a handoff's clock follows the run and ends at the time charged", () => {
  const app = appOf(), s = app.state, clock = createLiveClock();
  s.phase = "live"; s.t = 0.9; clock.read(app, s);
  Object.assign(s, { phase: "yac", yacStart: 0.9, run: { yards: 8 }, result: { kind: "run", yards: 8 } });
  app.runFilm = {};
  let was = clock.read(app, s);
  for (let k = 0; k < 3; k += 0.05) { s.t = 0.9 + k; const e = clock.read(app, s); assert.ok(e >= was); was = e; }
  assert.equal(was, playDuration(0.9));
  app.runFilm = null; s.phase = "dead";
  assert.equal(clock.read(app, s), playDuration(0.9));
});

test("replays, delays, two-point tries and the sideline show the series' own clock", () => {
  const live = () => { const a = appOf(); Object.assign(a.state, { phase: "live", t: 2 }); return a; };
  const c = createLiveClock();
  assert.ok(c.read(live(), live().state) > 2);
  for (const k of ["lastEntry", "replay", "loopReplay", "sideline"]) { const a = live(); a[k] = {}; assert.equal(c.read(a, a.state), null, k); }
  const two = live(); two.scenario = { isTwoPt: true }; assert.equal(c.read(two, two.state), null);
  const delay = live(); Object.assign(delay.state, { phase: "dead", result: { kind: "delay" } }); assert.equal(c.read(delay, delay.state), null);
  assert.equal(c.read(live(), null), null);
});

test("a spike or kneel runs the clock down to where the series leaves it, on a copy", () => {
  const cases = [
    ["spike", true, { quarter: 4, clock: 100, running: true }],
    ["spike", false, { quarter: 4, clock: 100, running: true }],
    ["kneel", true, { quarter: 4, clock: 100, running: true, us: 20, them: 10 }],
    ["kneel", true, { quarter: 4, clock: 100, running: false, us: 20, them: 10 }],
    ["kneel", true, { quarter: 3, clock: 20, running: true, us: 20, them: 10 }],
  ];
  for (const [kind, atLine, start] of cases) {
    const ser = newSeries(start), kept = JSON.stringify(ser);
    const cost = sitSnapCost(kind, ser, atLine);
    assert.equal(JSON.stringify(ser), kept, "the series is untouched");
    const real = newSeries(start);
    if (kind === "spike") spike(real, { getSet: atLine ? 0 : SPIKE_SET_TIME });
    else { if (real.running && real.playClock > 2) runoff(real, real.playClock - 2); kneel(real); }
    assert.equal(cost, real.quarter === ser.quarter ? ser.clock - real.clock : ser.clock, `${kind} ${JSON.stringify(start)}`);

    const app = appOf();
    app.game.sitGame.series = newSeries(start);
    app.state.phase = atLine ? "presnap" : "dead";
    app.sitSnap = { kind, t: 0 };
    const c = createLiveClock();
    assert.equal(c.read(app, app.state), 0);
    app.sitSnap.t = 0.8;
    assert.equal(c.read(app, app.state), cost);
  }
  assert.equal(sitSnapCost("spike", null, true), 0);
});

test("a two-point try and a pick six are named for what they were", () => {
  const scored = () => { const g = gameOf(ID, { quarter: 4, clock: 200, los: 95 }); applyPlay(g.sitGame.series, { kind: "complete", yards: 5, td: true }, { playTime: 5 }); return g; };
  const of = (g) => outcomeOf(g, g.sitGame.series);
  assert.equal(of(gameOf()), null);
  const g = scored();
  assert.deepEqual([of(g).kind, of(g).tone, of(g).points], ["td", "good", 6]);
  applyTry(g.sitGame.series, "two", null, { kind: "incomplete", yards: 0 });
  assert.deepEqual([of(g).kind, of(g).tone], ["twoFailed", "bad"]);
  assert.ok(of(g).short);
  const k = scored();
  applyTry(k.sitGame.series, "two", null, { kind: "complete", yards: 2, td: true });
  assert.deepEqual([of(k).kind, of(k).tone, of(k).points], ["twoGood", "good", 8]);
  const p = gameOf();
  applyPlay(p.sitGame.series, { kind: "int", yards: 0, pick6: true, turnover: true }, { playTime: 5 });
  assert.deepEqual([of(p).kind, of(p).tone, of(p).points], ["pick6", "bad", -7]);
});

// ------------------------------------------------------------ states

function bugOf(start = {}, app = appOf(gameOf(ID, { quarter: 4, clock: 300, us: 10, them: 17, timeouts: 3, oppTimeouts: 3, ...start }))) {
  const el = () => new FakeEl("div");
  const bug = el();
  const sb = createScoreboard({ app, stage: el(), bar: el(), bug, clock: el(), banner: el(), card: el(), tick: () => updateSituationClockHud(bug, app.game, null, sb.elapsed()) });
  const show = () => { sb.show(situationScorebug(app.game, app.theme), (b) => updateSituationClockHud(b, app.game, null, sb.elapsed())); return bug; };
  show();
  const [mine, theirs, clock, down, spot] = bug.children;
  return { app, sb, bug, show, ser: app.game.sitGame.series, mine, theirs, clock, down, spot };
}

const ENDS = [
  [{ kind: "td", points: 7 }, "Touchdown", "good"],
  [{ kind: "td", points: 8, tryKind: "two", tryGood: true }, "Two-point good", "good"],
  [{ kind: "td", points: 6, tryKind: "two", tryGood: false }, "Two-point no good", "bad"],
  [{ kind: "td", points: 7, tryKind: "pat", tryGood: true }, "Extra point good", "good"],
  [{ kind: "td", points: 6, tryKind: "pat", tryGood: false }, "Extra point missed", "bad"],
  [{ kind: "fg", points: 3 }, "Field goal good", "good"],
  [{ kind: "fgMiss" }, "Field goal missed", "bad"],
  [{ kind: "punt" }, "Punt", "over"],
  [{ kind: "int" }, "Intercepted", "bad"],
  [{ kind: "int", points: -7 }, "Pick Six", "bad"],
  [{ kind: "fumble" }, "Fumble lost", "bad"],
  [{ kind: "downs" }, "Turnover on downs", "bad"],
  [{ kind: "safety", points: -2 }, "Safety", "bad"],
  [{ kind: "clock" }, "Final", "over"],
  [{ kind: "other" }, "Drive over", "over"],
];

test("the end of a drive is said in plain words, in the room of down and spot", () => {
  for (const [over, text, tone] of ENDS) {
    const b = bugOf();
    assert.equal(b.bug.children.length, 5);
    assert.equal(b.down.getAttribute("data-sb-end"), null);
    b.ser.over = over;
    b.show();
    assert.deepEqual([b.down.textContent, b.down.getAttribute("data-tone")], [text, tone]);
    assert.equal(b.down.getAttribute("data-sb"), "down");
    assert.ok(b.down.getAttribute("data-sb-end"));
    assert.equal(b.bug.children.length, 4, `${text} leaves no stale spot`);
    assert.ok(text.length <= 18, text);
  }
  const half = bugOf({ quarter: 2 });
  half.ser.over = { kind: "clock" };
  half.show();
  assert.equal(half.down.textContent, "Halftime");
});

test("a touchdown waiting on its try reads as a touchdown, and the try as a down", () => {
  const b = bugOf({ los: 95, togo: 5 });
  applyPlay(b.ser, { kind: "complete", yards: 5, td: true }, { playTime: 5 });
  b.show();
  assert.deepEqual([b.down.textContent, b.down.getAttribute("data-tone"), b.bug.children.length], ["Touchdown", "good", 4]);
  b.app.game.pendingTwoPt = true;
  assert.ok(b.sb.stale());
  b.show();
  assert.deepEqual([b.down.textContent, b.down.getAttribute("data-tone"), b.down.getAttribute("data-sb-end"), b.bug.children[4].textContent], ["2-Pt Try", null, null, "OPP 2"]);
  // The next drive has its spot back.
  b.app.game.pendingTwoPt = false;
  b.app.game.sitGame.series = newSeries({ quarter: 4, clock: 200, los: 25 });
  b.show();
  assert.deepEqual([b.down.textContent, b.down.getAttribute("data-sb-end"), b.bug.children[4].textContent], ["1st & 10", null, "OWN 25"]);
});

test("the outcome's cell is as wide as the down and spot cells it replaces", () => {
  const css = read("qb/fp/scoreboard.css"), mine = read("qb/fp/scoreboard-states.css");
  const room = (src, re) => [...src.matchAll(re)].map((m) => +m[1]);
  const down = room(css, /\[data-sb="down"\] \{\s*min-width: calc\(([\d.]+)em/g), spot = room(css, /\[data-sb="spot"\] \{\s*min-width: calc\(([\d.]+)em/g);
  const both = room(mine, /\[data-sb-end\] \{\s*min-width: calc\(([\d.]+)em \+ 2 \* var\(--sb-dd-pad\) \+ 2 \* var\(--sb-pad\)\)/g);
  assert.equal(both.length, 2);
  both.forEach((v, i) => assert.ok(Math.abs(v - down[i] - spot[i]) < 1e-9, `${v}`));
  assert.deepEqual(room(mine, /--sb-spot: calc\(([\d.]+)em/g), spot);
  assert.match(mine, new RegExp(`--sb-call: ${CALL_MS}ms`));
  const tokens = read("qb/fp/menus-tokens.css");
  for (const [, t] of mine.matchAll(/var\((--ds-[a-z0-9-]+)/g)) assert.ok(tokens.includes(`${t}:`), t);
  assert.ok(!/https?:|data:|blob:|backdrop-filter/.test(mine));
  assert.match(mine, /prefers-reduced-motion: reduce[^]*animation: none/);
});

test("the clock is marked late only while the offense races it", () => {
  const at = (start, secs, goal = { kind: "win" }) => lateOf({ situation: { goal } }, newSeries({ quarter: 4, us: 10, them: 17, ...start }), secs);
  assert.deepEqual([121, 120, 60, 59, 0].map((s) => at({}, s)), ["", "late", "late", "last", "last"]);
  assert.equal(at({ them: 10 }, 30), "last", "tied");
  assert.equal(at({ us: 20 }, 30), "", "a lead run out");
  assert.equal(at({ quarter: 3 }, 30), "");
  assert.equal(at({ quarter: 2, us: 20 }, 90, { kind: "score_half" }), "late");
  const g = { situation: { goal: { kind: "win" } } }, ser = newSeries({ quarter: 4, us: 10, them: 17 });
  assert.equal(lateOf(g, { ...ser, over: { kind: "int" } }, 30), "");
  assert.equal(lateOf(g, { ...ser, pendingTry: {} }, 30), "");
  assert.equal(lateOf(g, null, 30), "");
});

test("the mark follows the clock shown during a play", () => {
  const b = bugOf({ clock: 122 });
  assert.equal(b.clock.getAttribute("data-sb-late"), null);
  b.sb.board();
  b.app.state.phase = "live";
  b.app.state.t = 3;
  const board = b.sb.board();
  assert.equal(b.clock.textContent, `Q4 ${board.live.clock}`);
  assert.equal(b.clock.getAttribute("data-sb-late"), "late");
  b.show();
  assert.equal(b.clock.getAttribute("data-sb-late"), "late", "a refresh keeps it");
  const writes = b.clock.writes;
  b.sb.tickClock();
  assert.equal(b.clock.writes, writes, "an unchanged mark is not written again");
  b.app.state.phase = "dead"; b.app.lastEntry = {};
  b.ser.clock = 40;
  b.show();
  assert.equal(b.clock.getAttribute("data-sb-late"), "last");
  b.ser.over = { kind: "int" };
  b.show();
  assert.equal(b.clock.getAttribute("data-sb-late"), null);
});

test("a timeout either side calls is named for a moment", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const b = bugOf();
  const { offense, defense } = b.app.game.situation;
  const call = () => b.down.getAttribute("data-sb-call");
  const marked = (c) => c.hasAttribute("data-sb-called");
  assert.equal(call(), null);

  callTimeout(b.ser, "off");
  b.show();
  assert.equal(call(), `${offense} timeout`);
  assert.equal(b.down.textContent, "1st & 10", "the down stays underneath");
  assert.deepEqual([marked(b.mine), marked(b.theirs), marked(b.spot)], [true, false, true]);
  assert.deepEqual(b.mine.querySelector(".to-pips").children.map(marked), [false, false, true]);
  b.show();
  assert.equal(call(), `${offense} timeout`, "a refresh keeps it");
  t.mock.timers.tick(CALL_MS);
  assert.equal(call(), null);
  assert.ok(!marked(b.mine) && !marked(b.spot) && !b.mine.querySelector(".to-pips").children.some(marked));
  b.show();
  assert.equal(call(), null);

  callTimeout(b.ser, "def");
  assert.ok(b.sb.stale(), "the defense's timeout reaches the bug at once");
  b.show();
  assert.equal(call(), `${defense} timeout`);
  assert.ok(marked(b.theirs));
  b.app.state.phase = "live";
  b.show();
  assert.equal(call(), null, "the snap clears it");
});

test("timeouts spent between drives or in another game are not called", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const b = bugOf();
  b.app.game.sitGame.series = newSeries({ quarter: 4, clock: 200, timeouts: 1, oppTimeouts: 0 });
  b.show();
  assert.equal(b.down.getAttribute("data-sb-call"), null);
  callTimeout(b.app.game.sitGame.series, "off");
  b.show();
  assert.ok(b.down.getAttribute("data-sb-call"));
  b.app.game = gameOf(ID, { timeouts: 0, oppTimeouts: 0 });
  b.show();
  assert.equal(b.down.getAttribute("data-sb-call"), null);
  t.mock.timers.tick(CALL_MS);
});

test("the Daily and a finished game are left as they are", () => {
  const parts = [h("span", { class: "dd", "data-sb": "down", text: "1st & 10" })];
  const daily = { game: { mode: "daily" }, state: { phase: "live", t: 3 } };
  assert.equal(stateParts(parts, daily), parts);
  const bug = new FakeEl("div");
  stateShown(bug, daily); stateTick(bug, daily);
  const b = bugOf();
  b.app.game.sitGame.series = null;
  b.show();
  assert.equal(b.bug.children.length, 0);
  assert.deepEqual(stateParts([], {}), []);
});
