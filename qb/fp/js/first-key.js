// Whether the Daily's first snap keeps its place under first person's
// options, known ahead of time, so the game can start on it at once.
//
// A game with its own options keys each snap under them before it is played,
// because a snap with no answer under them is replaced first (snap-flow.js
// keySlot). For the first snap that is a wait he can see ("Reading the
// defense…"), and it almost always ends the same way: the snap has a key and
// stays. So the verdict is shipped: one file listing, for the dates the
// Daily's first snaps are shipped for, the date-books whose first snap is
// replaced, each with its replacement keyed under the options
// (scripts/qb-fp-first-verdicts.mjs writes it and CI checks it, date by
// date, against the engine). A date-book not on the list starts at once and
// is keyed while the call comes in; the ball can't be snapped until the key
// is there (main.js). A date-book on the list starts at once on its
// replacement, which the flow takes as keyed (newGame's `firstSnap`). Every
// date waits as it always has when the file is missing, can't be read, or
// was written for another simulation or other options.
import { SIM_ID } from "../../js/app/sim-id.js";
import { unpack } from "../../js/app/first-snaps.js";
import { createShippedDailies } from "../../js/app/shipped-daily.js";
import { keyOptions, optionsMark } from "./options.js";

export const verdictsUrl = new URL("../data/first-snap-verdicts.json", import.meta.url);

// The file as shipped, or null when it isn't this simulation's and these
// options' (or isn't a file at all).
export function readVerdicts(file, simId = SIM_ID, mark = optionsMark()) {
  const ok = file && file.simId === simId && file.options === mark && Array.isArray(file.dates) && Array.isArray(file.replaced) && file.replacements && typeof file.replacements === "object";
  return ok ? { dates: new Set(file.dates), replaced: new Set(file.replaced), replacements: file.replacements } : null;
}

export async function loadVerdicts(fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== "function") return null;
  try {
    const res = await fetchImpl(verdictsUrl, { cache: "no-cache" });
    return res.ok ? readVerdicts(await res.json()) : null;
  } catch {
    return null;
  }
}

// "keeps": the first snap has a key under the options. "replaced": it is on
// the list. null: not known, so he waits for the key as before.
export function firstSnapVerdict(verdicts, dateKey, book) {
  if (!verdicts || !verdicts.dates.has(dateKey)) return null;
  return verdicts.replaced.has(`${dateKey}:${book}`) ? "replaced" : "keeps";
}

// A game about to start (the flow's gameReady): when its first snap is known
// to keep its place, the flow is told not to wait for the key before the
// huddle. The flow then keys the snap as it starts it, as it does for a game
// that keys in the background. Returns whether the game starts at once.
export function startAtOnce(game, verdicts) {
  if (!game.options.snapOptions || firstSnapVerdict(verdicts, game.options.dateKey, game.options.playbook) !== "keeps") return false;
  game.keyed = game.keyed || [];
  game.keyed[0] = true;
  return true;
}

// The first snap to hand the flow for a date-book on the list (newGame's
// `firstSnap`): its replacement, keyed and marked replaced, when it was drawn
// by this simulation, for this date and book, under the game's own options
// (`snapOptions`). The flow plays whatever it is handed, so this is the only
// check. Unpacked afresh for each game: the flow copies it shallowly, so its
// key is that game's alone. null for anything else: then the flow keys the
// snap and draws the replacement itself.
export function firstSnapFor(verdicts, dateKey, book, snapOptions, simId = SIM_ID) {
  if (!snapOptions || firstSnapVerdict(verdicts, dateKey, book) !== "replaced") return null;
  const entry = verdicts.replacements[`${dateKey}:${book}`];
  if (!entry || entry.simId !== simId || entry.date !== dateKey || entry.book !== book || entry.options !== optionsMark(snapOptions)) return null;
  try {
    const sc = unpack(entry.snap);
    return sc && sc.replaced === true && sc.analysis && sc.analysis.bestId ? sc : null;
  } catch {
    return null;
  }
}

export const dailyUrl = (dateKey, book) => new URL(`../data/dailies/${dateKey}-${book}.json`, import.meta.url);

// The whole Dailies and their keys drawn ahead of time for the dates the
// verdicts cover (shipped-daily.js), for the flow's `shippedDaily`. With no
// verdicts nothing is asked for. `read`: loadVerdicts()'s promise.
export function shippedDailies(read, { fetchImpl = (u, o) => globalThis.fetch(u, o), waitMs } = {}) {
  let verdicts = null;
  return createShippedDailies({
    known: (dateKey) => Promise.resolve(read).then((v) => !!(verdicts = v) && v.dates.has(dateKey)),
    fetchDaily: (dateKey, book) => fetchImpl(dailyUrl(dateKey, book), { cache: "no-cache" }),
    agrees: (dateKey, book, entry) => entry.firstReplaced === (firstSnapVerdict(verdicts, dateKey, book) === "replaced"),
    mark: optionsMark(),
    snapOptions: keyOptions(),
    waitMs,
  });
}

// The ball isn't snapped before the key for the play as he runs it is there:
// the snap's own (a first snap started at once is keyed while the call comes
// in), and the one the flow makes under a call of his at the line (a kill, an
// audible, a hard count or a dummy call that changed the snap: the flow's
// keyPending, while which the football holds). Situations keys snaps off-thread
// so the live play clock never stalls waiting for analysis.
export const keyIsHere = (app, flow = null) =>
  (app && app.game && app.game.mode === "situation" ? true : !!(app.scenario && app.scenario.analysis)) && !(flow && flow.keyPending());

// A snap pressed while the key under his call is being made is kept by the
// flow and fired when it lands. Before the snap's own key is in there is
// nothing to keep it for, and the press does nothing.
export const snapIsKept = (flow) => !!(flow && flow.keyPending());
