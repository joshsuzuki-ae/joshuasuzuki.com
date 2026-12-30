// The shown game clock and the score bug in less common states.
import test from "node:test";
import assert from "node:assert/strict";
import { outcomeOf } from "../qb/fp/js/scoreboard/news.js";
import { applyTry } from "../qb/js/sim/series.js";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { liveCost, finalCost, sitSnapCost, createLiveClock } from "../qb/fp/js/scoreboard/clock.js";
import { newSeries, applyPlay, playDuration, spike, kneel, runoff, SPIKE_SET_TIME } from "../qb/js/sim/series.js";
import { ID, gameOf, appOf, shownSecs } from "./qb-scoreboard/dom.mjs";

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
