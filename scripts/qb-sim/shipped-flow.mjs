// A First Person Daily played through the snap flow as the page plays it
// (qb/fp/js/main.js), on shipped Dailies or on the live oracle, for
// comparing the two.
import fs from "node:fs";
import { createSnapFlow } from "../../qb/js/app/snap-flow.js";
import { createGameEvents } from "../../qb/js/app/game-events.js";
import { pack } from "../../qb/js/app/first-snaps.js";
import { gameGrade } from "../../qb/js/sim/game.js";
import { SNAP_OPTIONS } from "../../qb/fp/js/options.js";
import { verdictsUrl, readVerdicts, startAtOnce, firstSnapFor } from "../../qb/fp/js/first-key.js";
import { snapshotDaily, applyDailyResume } from "../../qb/fp/js/resume.js";
import { playSnap } from "./flow-player.mjs";

export const snapOptions = { ...SNAP_OPTIONS, playerEyes: true };
export const verdicts = () => readVerdicts(JSON.parse(fs.readFileSync(verdictsUrl, "utf8")));
export const diskFetch = async (url) => (fs.existsSync(url) ? { ok: true, json: async () => JSON.parse(fs.readFileSync(url, "utf8")) } : { ok: false });
export const bytes = (v) => JSON.stringify(pack(v));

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

// Counts what reaches `oracle`.
export function counted(oracle) {
  const asked = [];
  return {
    asked,
    ...oracle,
    daily: (...a) => (asked.push("daily"), oracle.daily(...a)),
    analyze: (setup, o) => (asked.push(o && o.latestOnly ? "line" : "analyze"), oracle.analyze(setup, o)),
    replace: (...a) => (asked.push("replace"), oracle.replace(...a)),
  };
}

export function pageFlow({ dateKey, book, oracle, shippedDaily = null, shippedFirst = null, terminology = "book", file = verdicts() }) {
  const app = { paused: true, frames: [], replay: null, eventsSeen: 0, lastPhase: null, lastEntry: null };
  const clock = fakeClock();
  const prefs = { playbook: book, terminology };
  const h = { app, clock, prefs, resume: null, loading: [] };
  const hooks = {
    loading: (t) => h.loading.push(t),
    gameReady: (game) => {
      startAtOnce(game, file);
      if (h.resume) applyDailyResume(game, h.resume);
    },
  };
  const ui = new Proxy({}, { get: (_, k) => (k === "radio" ? ui : hooks[k] || (() => {})) });
  h.flow = createSnapFlow({ app, events: createGameEvents(), oracle, prefs, savePrefs() {}, tendencies: { observe() {}, finishDaily() {} }, dateKey, ui, clock, shippedFirst, shippedDaily });
  h.start = async (day = dateKey, resume = null) => {
    h.resume = resume;
    await h.flow.newGame({ dateKey: day, gameOptions: { snapOptions }, firstSnap: firstSnapFor(file, day, book, snapOptions) });
  };
  return h;
}

export async function settled(h) {
  const g = h.app.game;
  for (let i = 0; i < 20000 && h.app.scenario !== g.scenarios[g.index]; i++) await new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < 20000 && !g.scenarios[g.index]; i++) await new Promise((r) => setTimeout(r, 0));
  if (g.keying) await Promise.all(g.keying);
  if (h.app.scenario && h.app.scenario.analysisPromise) await h.app.scenario.analysisPromise;
}

const snapOf = ({ analysisPromise, ...sc }) => sc;

// Plays the game out from where it is. `how(i)`: options for playSnap.
// `stopAt`: stop before that snap and return what a reload would resume from.
export async function playOut(h, { how = () => ({}), stopAt = 5 } = {}) {
  const g = h.app.game;
  const snaps = [];
  while (!g.over) {
    if (g.index >= stopAt) return { snaps, resume: snapshotDaily(g, g.options.dateKey) };
    const i = g.index;
    if (!h.app.state || h.app.scenario !== g.scenarios[i] || h.app.recorded) h.flow.nextSnap();
    await settled(h);
    const before = bytes(snapOf(h.app.scenario));
    const { s } = await playSnap(h, i, i % 2 ? 15 : "first", how(i));
    for (let k = 0; k < 2000 && !h.app.lastEntry; k++) await new Promise((r) => setTimeout(r, 0));
    const e = h.app.lastEntry;
    snaps.push({ before, key: bytes(s.analysis), result: bytes(s.result), grade: bytes(e.grade), entry: bytes({ ...e, scenario: null }) });
    h.app.lastEntry = null;
  }
  return { snaps, grade: gameGrade(g), stats: bytes(g.stats), saved: bytes(h.prefs.daily), slots: bytes(g.scenarios.map(snapOf)) };
}
