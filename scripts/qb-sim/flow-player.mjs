// A Daily snap played the way the page plays it: through the snap flow
// (app/snap-flow.js) with no DOM, on a clock of its own. The call runs from
// the huddle (or is skipped, for a snap as soon as the call allows), the
// count is pressed at the line, and the answer is pressed at its moment.
// The fairness sweep and the parity test play through this, so what they
// count is what a player gets.
import { createSnapFlow } from "../../qb/js/app/snap-flow.js";
import { createGameEvents } from "../../qb/js/app/game-events.js";
import { createOracle } from "../../qb/js/app/oracle-client.js";
import { command, step, createSnap, autoThrowType } from "../../qb/js/sim/engine.js";
import { snapSetup } from "../../qb/js/sim/game.js";

const FRAME = 1 / 60;
// Frames between huts, the same as the answer key's (oracle.js HUT_STEPS).
const HUT_GAP = 9;

function fakeClock() {
  let now = 0;
  let next = 1;
  const timers = new Map();
  return {
    now: () => now,
    later: (fn, ms) => (timers.set(next, { at: now + ms, fn }), next++),
    cancel: (h) => timers.delete(h),
    advance(ms) {
      now += ms;
      for (const [h, tm] of [...timers]) if (tm.at <= now) (timers.delete(h), tm.fn());
    },
  };
}

const quiet = new Proxy({}, { get: (_, k) => (k === "radio" ? quiet : () => {}) });

// A flow on a Daily that is already built (`daily`: { scenarios, weather },
// e.g. a createGame's), for `book` on `dateKey`. `gameOptions` as the page
// passes them (first person's snapOptions); `prefs` (huddleStyle, ...).
// `ui`: the page's hooks, for a test that reads what the flow asked it to show (default: none).
// `keys`: the oracle's analyze and replace, if not the real ones.
// `firstSnap`: the first snap handed to newGame already keyed (snap-flow.js).
export async function flowFor({ daily, dateKey, book, gameOptions = null, prefs = {}, ui = quiet, keys = {}, firstSnap = null }) {
  const app = { paused: true, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
  const clock = fakeClock();
  const flow = createSnapFlow({
    app,
    events: createGameEvents(),
    // The page's own oracle client (inline, with no Worker here), on a Daily already built.
    oracle: { ...createOracle(), ...keys, daily: async () => daily },
    prefs: { playbook: book, ...prefs },
    savePrefs() {},
    tendencies: { observe() {}, finishDaily() {} },
    dateKey,
    ui,
    clock,
  });
  await flow.newGame({ dateKey, gameOptions, firstSnap });
  return { app, flow, clock };
}

// Waits out the keying a game with its own options does before a snap.
async function settle(h, index) {
  for (let i = 0; i < 5000 && !(h.app.state && h.app.game.index === index && h.app.scenario === h.app.game.scenarios[index]); i++) await new Promise((r) => setTimeout(r, 0));
  if (h.app.state && h.app.scenario && h.app.scenario.analysisPromise) await h.app.scenario.analysisPromise;
}

// Plays snap `index`. `snapAt`: "first" (skip the call, snap the moment it
// allows) or a play-clock reading to press the count at. `press(s, flow)`:
// what he does once the ball is snapped (default: the answer of the key in
// force at its moment). `calls`: calls at the line, [{ clock, make(s) }], each
// made (flow.act(make(s)), skipped when it returns null) once the play clock
// reads `clock` or less; the count isn't pressed before the last of them.
// While the flow makes a key under them the game's clock stands and the
// inline oracle works. Returns the snap's state at the whistle.
// `twin`: press the answer's twin (oracle.js TWIN) where the key has one.
export async function playSnap(h, index, snapAt, { press = null, calls = [], twin = false } = {}) {
  const pick = (k) => k && ((twin && k.twin && k.reads.find((r) => r.id === k.twin)) || k.reads[0]);
  const { app, flow, clock } = h;
  if (app.game.index !== index || !app.state || app.state.phase !== "presnap" || app.recorded) {
    // Playing the last snap ends the game; this plays one again.
    app.game.over = false;
    app.game.index = index;
    flow.nextSnap();
  }
  await settle(h, index);
  const s = app.state;
  let an = s.analysis || app.scenario.analysis;
  let rd = pick(an);
  let huts = 0;
  let gap = 0;
  let called = false;
  let made = 0;
  for (let i = 0; i < 60 * 90; i++) {
    if (flow.keyPending()) {
      await new Promise((r) => setTimeout(r, 0));
      continue;
    }
    clock.advance(1000 * FRAME);
    flow.tick(FRAME, clock.now());
    flow.pumpEvents();
    if (s.phase === "presnap") {
      // A recall or wristband huddle, done right: the next word, the real row.
      if (app.flow && app.flow.stage === "recall") {
        const rc = app.recall;
        if (rc && !rc.done) flow.recallPick(rc.shuffled.find((e) => !e.used && e.w === rc.words[rc.picked]));
        if (app.wristband && !app.wristband.found) flow.wristPick(app.wristband.rows.find((r) => r.real));
      }
      // (With calls at the line, their moments are on the clock at the line: the huddle is skipped.)
      if (app.huddle && (snapAt === "first" || calls.length)) flow.skipAhead();
      const atLine = app.flow && app.flow.stage === "line";
      // A key made under protection calls carries them: he makes them as he gets to the line.
      if (atLine && !called) {
        called = true;
        const c = an && an.calls;
        if (c) {
          if (s.mikeId !== c.mikeId) flow.act({ type: "mike", id: c.mikeId });
          if (s.slide !== c.slide) flow.act({ type: "slide", value: c.slide });
          if (c.protection === "max" && !s.maxProtect) flow.act({ type: "maxProtect" });
        }
      }
      while (atLine && made < calls.length && s.playClock <= calls[made].clock) {
        const cmd = calls[made++].make(s);
        if (cmd) flow.act(cmd);
      }
      const time = made === calls.length && (snapAt === "first" || s.playClock <= Number(snapAt));
      if (atLine && time && huts < s.snapCount && --gap <= 0) {
        flow.doSnap();
        huts++;
        gap = HUT_GAP;
      }
    } else if (s.phase === "live" && s.ball.state === "held") {
      // The key for the snap as he took it (snapped in jet motion, its own).
      if (s.analysis && s.analysis !== an) [an, rd] = [s.analysis, pick(s.analysis)];
      if (press) press(s, flow);
      else if (rd && s.t >= rd.idealT) flow.throwTo(rd.id);
    }
    if (app.recorded || (s.phase === "dead" && !app.runFilm)) break;
  }
  for (let i = 0; i < 60 * 20 && app.runFilm; i++) flow.tick(FRAME, clock.now());
  return { s, an, rd };
}

// The same snap played in the simulation alone, the way the answer key plays
// it (oracle.js): set at the line with 20 on the clock, the key's calls made,
// the count at `snapAt`, a hut every HUT_GAP frames, the answer at its moment.
export function simAnswer(game, sc, rd, snapAt) {
  const s = createSnap({ ...snapSetup(game, sc), playClock: 20 });
  s.analysis = sc.analysis;
  command(s, { type: "set" });
  const calls = sc.analysis.calls;
  if (calls) {
    if (s.mikeId !== calls.mikeId) command(s, { type: "mike", id: calls.mikeId });
    if (s.slide !== calls.slide) command(s, { type: "slide", value: calls.slide });
    if (calls.protection === "max" && !s.maxProtect) command(s, { type: "maxProtect" });
  }
  if (snapAt !== "first") while (s.phase === "presnap" && s.playClock > Number(snapAt)) step(s);
  for (let h = 0; h < s.snapCount && s.phase === "presnap"; h++) {
    command(s, { type: "hut" });
    for (let i = 0; i < HUT_GAP; i++) step(s);
  }
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) step(s);
  let thrown = false;
  for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
    if (!thrown && s.phase === "live" && s.t >= rd.idealT) thrown = command(s, { type: "throw", id: rd.id, throwType: autoThrowType(s, s.byId[rd.id]) });
    step(s);
  }
  return s;
}
