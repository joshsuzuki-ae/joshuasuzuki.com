import { SIM_ID } from "./sim-id.js";
import { pack, unpack } from "./first-snaps.js";
import { dailyRequest } from "./daily-request.js";
import { createGame, snapSetup } from "../sim/game.js";
import { keyHasAnswer } from "../sim/key-answer.js";

// A whole Daily drawn ahead of time, with each snap's answer key under a
// game's own options and the replacement of each snap that has no answer
// under them (scripts/qb-fp-dailies.mjs). One file a date and book, so the
// page fetches only the Daily it plays.
//
// `over(oracle)` stands in front of the oracle and answers from the file
// what the file holds: the Daily, a key whose setup is exactly a shipped
// snap's, and a replacement asked for among exactly the snaps it was drawn
// among. The flow (snap-flow.js) keys, replaces and grades as it always has.
// Everything else goes to the oracle: a down replayed after a delay of game,
// a key under calls at the line, a Situation's snaps. So does a Daily whose
// file is missing, late, damaged, or of another simulation or other options.

export const DAILY_SNAPS = 5;
// How long a file is waited for before the Daily is drawn live.
export const SHIPPED_WAIT_MS = 4000;

// A checksum of the file's contents (cyrb53), so a damaged file isn't played.
export function checksum(text) {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 2654435761);
    b = Math.imul(b ^ c, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (4294967296 * (2097151 & b) + (a >>> 0)).toString(36);
}

const text = (v) => JSON.stringify(pack(v));
const isObject = (v) => !!v && typeof v === "object" && !Array.isArray(v);

// What a key depends on. The terminology only words the call (engine.js rebuildCall).
export const setupMark = (setup) => text({ ...setup, terminology: null });

// What a replacement depends on (game.js replaceSnap).
export function replaceMark(game, index, snapOptions) {
  const { prebuilt, terminology, asyncAnalyze, snapOptions: own, ...options } = game.options;
  return text({
    knobs: game.knobs,
    options: { ...options, snapOptions: own ? { ...own, playerEyes: false } : null },
    weather: game.weather,
    scenarios: game.scenarios.map(({ analysis, analysisPromise, ...sc }) => sc),
    index,
    snapOptions,
  });
}

// The game the flow plays a Daily in (snap-flow.js newGame and ownKeys).
export function ownGame(dateKey, book, day, snapOptions) {
  const { knobs, options } = dailyRequest(dateKey, book);
  const prebuilt = { ...day, scenarios: day.scenarios.map((sc) => ({ ...sc, analysis: null, analysisPromise: null })) };
  return createGame("daily", knobs, { ...options, asyncAnalyze: true, terminology: "book", snapOptions, prebuilt });
}

const isKey = (k) => isObject(k) && Array.isArray(k.reads) && k.reads.every(isObject);
const isSnap = (sc, book) => isObject(sc) && sc.daily === true && sc.book === book && Number.isFinite(sc.seed) && typeof sc.concept === "string" && typeof sc.coverage === "string" && "analysis" in sc;

// The snaps a replacement was drawn among: the Daily's, with the earlier
// replacements it names (`after`, indexes into `replaced`) in their slots.
export function among(day, replaced, after) {
  const scenarios = day.scenarios.slice();
  for (const k of after) scenarios[replaced[k].slot] = replaced[k].snap;
  return { ...day, scenarios };
}

// A file read and checked, or null when it can't be used.
export function readShippedDaily(file, { dateKey, book, mark, snapOptions, simId = SIM_ID }) {
  try {
    if (!isObject(file) || file.simId !== simId || file.options !== mark || file.date !== dateKey || file.book !== book) return null;
    const body = file.body;
    if (!isObject(body) || file.sum !== checksum(JSON.stringify(body))) return null;
    const { daily, keys, replaced } = unpack(body);
    if (!isObject(daily) || !isObject(daily.weather) || !Array.isArray(daily.scenarios) || daily.scenarios.length !== DAILY_SNAPS) return null;
    if (!daily.scenarios.every((sc) => isSnap(sc, book) && sc.analysis === null)) return null;
    if (!Array.isArray(keys) || keys.length !== DAILY_SNAPS || !keys.every((k) => k === null || isKey(k))) return null;
    if (!Array.isArray(replaced)) return null;
    const done = [];
    for (const [i, r] of replaced.entries()) {
      if (!isObject(r) || !Number.isInteger(r.slot) || r.slot < 0 || r.slot >= DAILY_SNAPS || keyHasAnswer(keys[r.slot])) return null;
      if (!Array.isArray(r.after) || !r.after.every((k) => Number.isInteger(k) && k >= 0 && k < i && replaced[k].slot < r.slot)) return null;
      if (!isSnap(r.snap, book) || !(r.snap.analysis === null || isKey(r.snap.analysis))) return null;
      done[r.slot] = true;
    }
    if (keys.some((k, i) => !keyHasAnswer(k) && !done[i])) return null;

    const game = ownGame(dateKey, book, daily, snapOptions);
    const keyed = daily.scenarios.map((sc, i) => ({ seed: sc.seed, mark: setupMark({ ...snapSetup(game, sc), playerEyes: false }), packed: body.keys[i] }));
    const drawn = replaced.map((r, i) => ({ slot: r.slot, mark: replaceMark(ownGame(dateKey, book, among(daily, replaced, r.after), snapOptions), r.slot, { ...snapOptions, playerEyes: false }), packed: body.replaced[i].snap }));
    return { packed: body.daily, firstReplaced: !!done[0], keyed, drawn };
  } catch {
    return null;
  }
}

// The Daily as the worker hands it over, its snaps sharing the day's weather.
function dailyOf(entry) {
  const d = unpack(entry.packed);
  const w = text(d.weather);
  for (const sc of d.scenarios) if (text(sc.weather) === w) sc.weather = d.weather;
  return d;
}

// `load`'s answer, or null once `ms` have passed. The wait is counted in
// short steps, so time the page spends too busy to take in an answer (the
// world's first draw) doesn't use it up.
function within(load, ms) {
  return new Promise((resolve) => {
    const stepMs = Math.min(250, ms);
    let left = ms;
    let last = Date.now();
    let timer;
    const tick = () => {
      const now = Date.now();
      left -= Math.max(stepMs, Math.min(now - last, 1000));
      last = now;
      if (left > 0) timer = setTimeout(tick, stepMs);
      else resolve(null);
    };
    timer = setTimeout(tick, stepMs);
    Promise.resolve()
      .then(load)
      .catch(() => null)
      .then((v) => {
        clearTimeout(timer);
        resolve(v || null);
      });
  });
}

// `known(dateKey)`: whether the date has files (may be a promise).
// `url(dateKey, book)`: where one is. `agrees(dateKey, book, entry)`: a
// further check of the game's own.
export function createShippedDailies({ known, url, agrees = () => true, mark, snapOptions, fetchImpl = (...a) => globalThis.fetch(...a), waitMs = SHIPPED_WAIT_MS }) {
  const bySeed = new Map();
  const drawn = new Map();

  async function load(dateKey, book) {
    if (!(await known(dateKey))) return null;
    const res = await fetchImpl(url(dateKey, book), { cache: "no-cache" });
    if (!res.ok) return null;
    const entry = readShippedDaily(await res.json(), { dateKey, book, mark, snapOptions });
    return entry && agrees(dateKey, book, entry) ? entry : null;
  }

  function take(entry) {
    for (const k of entry.keyed) {
      if (!bySeed.has(k.seed)) bySeed.set(k.seed, new Map());
      bySeed.get(k.seed).set(k.mark, k.packed);
    }
    for (const r of entry.drawn) drawn.set(r.mark, r.packed);
    return dailyOf(entry);
  }

  const find = (fn) => {
    try {
      return fn();
    } catch {
      return undefined;
    }
  };

  return {
    // The oracle with the files in front of it, and the first snaps' source
    // asked only when there is no file.
    over(oracle, shippedFirst = null) {
      const asked = new Map();
      const front = {
        ...oracle,
        daily(knobs, options, opts) {
          const day = options && options.dateKey;
          const book = options && options.playbook;
          const plain = find(() => text({ knobs, options }) === text(dailyRequest(day, book)));
          if (!plain) return oracle.daily(knobs, options, opts);
          const got = within(() => load(day, book), waitMs);
          asked.set(`${day}:${book}`, got);
          return got.then((entry) => (entry ? take(entry) : oracle.daily(knobs, options, opts)));
        },
        // Whether a Daily of that date came from a file.
        shippedOn: async (day) => (await Promise.all([...asked].filter(([k]) => k.startsWith(`${day}:`)).map(([, got]) => got))).some(Boolean),
        analyze(setup, opts) {
          const here = bySeed.get(setup && setup.seed);
          if (here && !(opts && opts.latestOnly) && !setup.callsMade) {
            const hit = find(() => here.get(setupMark(setup)));
            if (hit !== undefined) {
              if (oracle.prefetch) oracle.prefetch();
              return Promise.resolve(unpack(hit));
            }
          }
          return oracle.analyze(setup, opts);
        },
        replace(game, index, options) {
          const hit = drawn.size ? find(() => drawn.get(replaceMark(game, index, options))) : undefined;
          return hit !== undefined ? Promise.resolve(unpack(hit)) : oracle.replace(game, index, options);
        },
      };
      const first = shippedFirst && ((day, book) => Promise.resolve(asked.get(`${day}:${book}`)).then((entry) => (entry ? null : shippedFirst(day, book))));
      return { oracle: front, shippedFirst: first };
    },
  };
}
