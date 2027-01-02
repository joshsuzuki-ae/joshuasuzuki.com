// Hundreds of finished, graded first-person snaps for the HUD's tests: the
// shipped first snaps of each Daily, each played several ways so every kind
// of outcome turns up.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createSnap, command, step, autoThrowType } from "../../qb/js/sim/engine.js";
import { createGame, snapSetup, recordSnap } from "../../qb/js/sim/game.js";
import { dailyRequest } from "../../qb/js/app/daily-request.js";
import { unpack } from "../../qb/js/app/first-snaps.js";
import { GOAL_OPP } from "../../qb/js/sim/field.js";
import { SNAP_OPTIONS } from "../../qb/fp/js/options.js";

const DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "qb", "data", "first-snaps");

// [{ date, book, game, scenario }], spread over dates and playbooks.
export function shippedSnaps(count = 60) {
  const dates = fs.readdirSync(DIR).filter((f) => f.endsWith(".json")).sort();
  const out = [];
  for (let i = 0; out.length < count && i < dates.length * 12; i++) {
    const file = dates[i % dates.length];
    const day = JSON.parse(fs.readFileSync(path.join(DIR, file), "utf8"));
    const books = Object.keys(day.books).sort();
    const book = books[(i + Math.floor(i / dates.length)) % books.length];
    const date = file.slice(0, 10);
    const { knobs, options } = dailyRequest(date, book);
    const game = createGame("daily", knobs, { ...options, asyncAnalyze: true, terminology: "book", snapOptions: { ...SNAP_OPTIONS, playerEyes: true }, prebuilt: unpack(day.books[book]) });
    out.push({ date, book, game, scenario: game.scenarios[0] });
  }
  return out;
}

export function atLine({ game, scenario }) {
  const s = createSnap({ ...snapSetup(game, scenario), playClock: 20 });
  s.analysis = scenario.analysis || null;
  command(s, { type: "set" });
  return s;
}

export function snapBall(s) {
  for (let h = 0; h < s.snapCount && s.phase === "presnap"; h++) {
    command(s, { type: "hut" });
    for (let i = 0; i < 9; i++) step(s);
  }
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) {
    if (i % 30 === 29) command(s, { type: "hut" });
    step(s);
  }
  return s;
}

const reads = (s) => (s.analysis && s.analysis.reads) || [];
const throwTo = (s, id, throwType) => (s.byId[id] ? command(s, { type: "throw", id, throwType: throwType || autoThrowType(s, s.byId[id]) }) : false);
const nth = (s, i) => (s.reads.length ? s.reads[i % s.reads.length].id : null);

// A moment set on the earlier clock, moved by how much later this drop is.
const on = (s, t) => t + (s.clock ? s.clock.shift : 0);

// Each way of playing a snap: calls at the line, then one decision in play.
export const WAYS = {
  answer: {
    line(s) {
      const c = s.analysis && s.analysis.calls;
      if (!c) return;
      if (s.mikeId !== c.mikeId) command(s, { type: "mike", id: c.mikeId });
      if (s.slide !== c.slide) command(s, { type: "slide", value: c.slide });
      if (c.protection === "max" && !s.maxProtect) command(s, { type: "maxProtect" });
    },
    live(s) {
      const rd = reads(s)[0];
      if (s.t < (rd ? rd.idealT : on(s, 2))) return false;
      return throwTo(s, rd ? rd.id : nth(s, 0));
    },
  },
  late: { live: (s, i) => s.t >= on(s, 3.2) && throwTo(s, nth(s, i + 1), "bullet") },
  early: { live: (s, i) => s.t >= on(s, 1.1) && throwTo(s, nth(s, i + 2), "lob") },
  hold: { live: () => false },
  away: { live: (s) => s.t >= on(s, 2.6) && command(s, { type: "throwAway" }) },
  run: { live: (s) => s.t >= on(s, 2) && command(s, { type: "run", decidedAt: s.t }) },
  escape: {
    live(s, i) {
      if (s.t >= on(s, 1.8) && s.t < on(s, 1.82)) command(s, { type: "escape", dir: i % 2 ? 1 : -1, decidedAt: s.t });
      return s.t >= on(s, 3) && throwTo(s, nth(s, i));
    },
  },
  audible: {
    line: (s, i) => s.audibles && s.audibles.length && command(s, { type: "audible", concept: s.audibles[i % s.audibles.length] }),
    live: (s, i) => s.t >= on(s, 2.2) && throwTo(s, nth(s, i)),
  },
  give: { live: (s) => command(s, { type: "give" }) || (s.t >= on(s, 2.4) && throwTo(s, nth(s, 0))) },
  delay: { wait: true },
};

export function playOne(snap, way, i = 0) {
  const w = WAYS[way];
  const s = atLine(snap);
  const events = [];
  const drain = () => {
    while (s.events.length) events.push(s.events.shift());
  };
  if (w.line) w.line(s, i);
  if (!w.wait) snapBall(s);
  let done = false;
  for (let k = 0; k < 3000 && s.phase !== "dead"; k++) {
    if (!done && w.live && s.phase === "live" && !s.struggle) done = !!w.live(s, i);
    step(s);
    drain();
  }
  if (s.phase !== "dead" || !s.result) return null;
  const game = { ...snap.game, stats: { ...snap.game.stats }, snaps: [], index: 0, over: false };
  const entry = recordSnap(game, snap.scenario, s);
  return { ...snap, game, state: s, entry, events, way };
}

let cache = null;
// `count` finished snaps, every way in turn.
export function playedSnaps(count = 300) {
  if (cache && cache.length >= count) return cache.slice(0, count);
  const ways = Object.keys(WAYS);
  const base = shippedSnaps(Math.ceil(count / 4) + 4);
  const out = [];
  for (let i = 0; out.length < count && i < count * 2; i++) {
    const way = i % 25 === 24 ? "delay" : ways[i % (ways.length - 1)];
    const p = playOne(base[i % base.length], way, i);
    if (p) out.push(p);
  }
  cache = out;
  return out;
}

// Up to `count` touchdowns, from the same snaps moved to the opponent's 5.
// Few first snaps start near the end zone, so 300 of them hold about three
// touchdowns and sometimes none. From the 5 about half of them score.
export function touchdowns(snaps, count = 3, tries = 40) {
  const los = GOAL_OPP - 5;
  const out = [];
  for (let i = 0; i < tries && out.length < count; i++) {
    const { date, book, game, scenario } = snaps[i % snaps.length];
    const near = { ...scenario, los, togo: GOAL_OPP - los, analysis: null, analysisPromise: null };
    const p = playOne({ date, book, game, scenario: near }, "answer", i);
    if (p && p.state.result.td) out.push(p);
  }
  return out;
}

// What no line shown to a player may contain.
export const BROKEN = /undefined|\bnull\b|NaN|\[object|Infinity|\s{2,}|\s[,.;:]|::|\.\.(?!\.)|\+0\b|-0\b|−0\b|\b1 (yards|yds)\b|Madden|\bPFF\b|\bEA\b/;
