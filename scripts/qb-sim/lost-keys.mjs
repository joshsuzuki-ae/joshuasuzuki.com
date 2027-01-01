// Finds Daily snaps whose key has no best read under the center's calls
// with first person's options on: the snaps protectionCalls, differentMike
// and firstPersonKeyless in find-test-pins.mjs are pinned to. They can be
// rarer than one in several hundred Dailies, so whole Dailies aren't built
// to look for them. The first draws each slot would try are looked at
// cheaply, and only a Daily with a likely one is built and checked.
//
// The search goes in rounds of a fixed number of Dailies. What earlier
// rounds saw decides which concept and coverage pairs later rounds look at,
// so the result doesn't depend on how many threads run it.
import fs from "node:fs";
import { createGame, snapSetup, replaceSnap } from "../../qb/js/sim/game.js";
import { KNOBS } from "../../qb/js/sim/knobs.js";
import { analyzeSnap, freshSnap, callsChangePlay } from "../../qb/js/sim/oracle.js";
import { createSnap, command, step, readyToSnap, autoThrowType, earliestRelease, callsFor, keyFits } from "../../qb/js/sim/engine.js";
import { gradeSnap, callsText } from "../../qb/js/sim/grading.js";
import { keyHasAnswer } from "../../qb/js/sim/key-answer.js";
import { KEY_CLOCK, windupOf } from "../../qb/js/sim/key-clock.js";
import { COVERAGES } from "../../qb/js/sim/defense.js";
import { PLAYBOOK_ORDER } from "../../qb/js/sim/playbooks.js";
import { DAILY_PLAN_FROM } from "../../qb/js/sim/daily-plan.js";

const CALLS = { protectionCalls: true, scramble: true, fullCall: true };
export const FIRST_PERSON = { ...CALLS, playerEyes: false };

const SEARCH = {
  round: 400, // Dailies looked at in a round
  rounds: 60, // most rounds
  draws: 2, // draws looked at in each slot
  chunk: 20, // Dailies a task
  batch: 6, // likely Dailies built at a time
  known: 16, // tries after which a pair that never lost its key is mostly passed over
  spare: 16, // one in this many of those is still looked at
  slack: 0.5, // seconds past the first possible press the rush is watched
  whole: 60, // whole Dailies keyed in full when the quick look found too few
};

const DAY = 864e5;
const START = Date.parse(`${DAILY_PLAN_FROM}T00:00:00Z`);
const dayAt = (d) => new Date(START + d * DAY).toISOString().slice(0, 10);
// The i-th Daily looked at: every book of each day from the first planned one.
const dailyAt = (i) => [PLAYBOOK_ORDER[i % PLAYBOOK_ORDER.length], dayAt(Math.floor(i / PLAYBOOK_ORDER.length))];

const build = (book, dateKey) => createGame("daily", KNOBS, { dateKey, playbook: book, terminology: "book" });
const withOptions = (game, snapOptions) => ({ ...game, options: { ...game.options, snapOptions } });
const pressure = (coverage) => !!(COVERAGES[coverage] && COVERAGES[coverage].pressure);

// ------------------------------------------------------------ the draws

// A second copy of game.js that asks `peek` for its answer keys, so the
// draws it would try can be seen without keying them. A prebuilt game made
// by the copy still rolls its weather from the game's own dice.
let peek = null;
let drawer = null;
async function loadDrawer() {
  if (drawer !== null) return drawer;
  try {
    const url = new URL("../../qb/js/sim/game.js", import.meta.url);
    const hook = /import\s*\{\s*analyzeSnap\s*\}\s*from\s*"\.\/oracle\.js";?/;
    const weather = "game.weather = options.prebuilt.weather;";
    const src = fs.readFileSync(url, "utf8");
    if (!hook.test(src) || !src.includes(weather)) return (drawer = false);
    globalThis.lostKeysPeek = (setup) => peek(setup);
    const copy = src.replace(hook, "const analyzeSnap = (setup) => globalThis.lostKeysPeek(setup);").replace(weather, "game.weather = rollWeather(rng);").replace(/from\s*"(\.[^"]+)"/g, (_, p) => `from "${new URL(p, url).href}"`);
    drawer = await import(`data:text/javascript;base64,${Buffer.from(copy).toString("base64")}`);
  } catch {
    drawer = false;
  }
  return drawer;
}
// A key every draw keeps.
const KEPT = { reads: [{ id: "none", value: 9, comp: 1, air: 99, ypa: 99, idealT: 1 }], bestId: "none", clear: true, beaten: false, sackT: Infinity };

// [{ slot, draw, setup }] for the first draws of each slot.
function drawsOf(G, book, dateKey) {
  const game = G.createGame("daily", KNOBS, { dateKey, playbook: book, terminology: "book", prebuilt: { scenarios: [], weather: null } });
  const out = [];
  for (let slot = 0; slot < game.total; slot++) {
    let draw = 0;
    let first = null;
    peek = (setup) => {
      if (draw > SEARCH.draws + 20) throw new Error("the draw turns down every key");
      first ||= setup;
      if (draw < SEARCH.draws) out.push({ slot, draw, setup });
      return ++draw < SEARCH.draws ? null : KEPT;
    };
    const sc = G.addDailySnap(game);
    // Later slots lean away from the coverages before them: take the first draw's.
    if (first) Object.assign(sc, { coverage: first.coverage, formation: first.formation });
    // Before the planned draw the slots share one stream: only the first is known.
    if (!game.scenarios[slot].moment) break;
  }
  return out;
}

// ------------------------------------------------------------ quick looks

// Whether the rush gets home near or before the first press the key weighs.
function rushedEarly(setup) {
  const s = freshSnap(setup, {}, 12, true);
  if (s.phase === "dead") return true;
  if (!s.beats || !s.beats.length) return false;
  const until = Math.max(earliestRelease(s), s.beats[0] - KEY_CLOCK.before + windupOf(s)) + KEY_CLOCK.sackMargin + SEARCH.slack;
  while (s.phase !== "dead" && !s.tackle && s.t < until) step(s);
  return !!s.tackle || s.phase === "dead";
}
// Whether no read can be thrown before the rush on the key's own snap.
function noReads(setup) {
  const an = analyzeSnap(setup, { variants: 1, underCalls: true, inMotion: true, sackT: Infinity });
  return !an || !an.reads.length;
}

const kindOf = (an) => (!an || !an.bestId ? "none" : an.calls ? "calls" : null);
const otherMike = (an) => !!(an && an.calls && an.calls.mikeId && an.calls.mikeId !== "d_MIKE" && !an.calls.protection);

// One task: the likely snaps among Dailies [from, to).
async function look({ from, to, dull }) {
  const G = await loadDrawer();
  if (!G) return null;
  const passed = new Set(dull);
  const seen = {};
  const found = [];
  for (let i = from; i < to; i++) {
    const [book, dateKey] = dailyAt(i);
    let draws;
    try {
      draws = drawsOf(G, book, dateKey);
    } catch {
      return null;
    }
    for (const { slot, draw, setup } of draws) {
      if (!pressure(setup.coverage)) continue;
      const pair = `${setup.concept}/${setup.coverage}`;
      if (passed.has(pair) && (i + slot + draw) % SEARCH.spare) continue;
      const tally = (seen[pair] ||= [0, 0]);
      tally[0]++;
      const fp = { ...setup, ...CALLS };
      if (!rushedEarly(fp) || !noReads(fp)) continue;
      if (noReads(setup)) continue;
      tally[1]++;
      const plain = analyzeSnap(setup, { variants: 8 });
      if (!keyHasAnswer(plain)) continue;
      const an = analyzeSnap(fp, { variants: 8 });
      const kind = kindOf(an);
      if (kind) found.push({ book, dateKey, slot, seed: setup.seed, kind, mike: otherMike(an) });
    }
  }
  return { seen, found };
}

// ------------------------------------------------------------ what the tests ask

function callsHold(game, i, an) {
  const sc = game.scenarios[i];
  const c = an && an.calls;
  if (!pressure(sc.coverage) || game.scenarios.find((x) => x.concept === sc.concept) !== sc) return false;
  if (!(an && an.bestId && c && c.mikeId && c.mikeNum && (c.slide === 1 || c.slide === -1))) return false;
  const s = createSnap({ ...snapSetup(withOptions(game, CALLS), sc), mikeId: c.mikeId, slide: c.slide, ...(c.protection ? { protection: c.protection } : null) });
  return s.reads.some((r) => r.id === an.bestId);
}

// The test's own way of playing a snap with and without the key's calls.
function played(setup, an, calls) {
  const s = createSnap(setup);
  s.analysis = an;
  command(s, { type: "set" });
  let called = !calls;
  for (let i = 0; i < 2000 && s.phase === "presnap"; i++) {
    if (!called && s.playClock < 18.5 && readyToSnap(s)) {
      called = true;
      if (s.mikeId !== an.calls.mikeId) command(s, { type: "mike", id: an.calls.mikeId });
      if (s.slide !== an.calls.slide) command(s, { type: "slide", value: an.calls.slide });
      if (callsChangePlay({ ...setup, lineCalls: an.calls }, callsFor(an, s.callsMade)) || !keyFits(s)) return null;
    }
    if (s.playClock < 18 && readyToSnap(s)) command(s, { type: "hut" });
    step(s);
  }
  let thrown = false;
  for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
    if (!thrown && s.phase === "live" && s.t >= an.reads[0].idealT) thrown = !!command(s, { type: "throw", id: an.bestId, throwType: autoThrowType(s, s.byId[an.bestId]) });
    step(s);
  }
  return s.result ? { s, g: gradeSnap(s) } : null;
}

function mikeHolds(game, i, an) {
  const sc = game.scenarios[i];
  if (!otherMike(an) || game.scenarios.find((x) => x.concept === sc.concept) !== sc) return false;
  const c = an.calls;
  if (callsText(c, { mikeId: "d_MIKE", slide: -1 }) !== `point the ${c.mikeLabel}, No. ${c.mikeNum}, ${c.slide < 0 ? "Lion" : "Ram"}`) return false;
  const setup = snapSetup(withOptions(game, CALLS), sc);
  const made = played(setup, an, true);
  if (!made || !made.s.throwInfo) return false;
  const g = made.g;
  if (!(g.best && g.best.simulated && /^point the /.test(g.best.calls) && g.checks.presnap === 1 && g.play === g.answerWorth)) return false;
  if (g.notes.some((n) => /started before the snap/.test(n))) return false;
  const not = played(setup, an, false);
  if (!not || not.s.result.kind !== "sack" || not.g.checks.presnap !== -1) return false;
  return not.g.notes.some((n) => /came free/.test(n) && /Point No\. /.test(n)) && !!not.g.best && not.g.best.calls === g.best.calls;
}

// Whether the Daily has a keyless snap and every one of them is replaced as the test asks.
function keylessHolds(game) {
  const fp = withOptions(game, FIRST_PERSON);
  let n = 0;
  for (let i = 0; i < game.scenarios.length; i++) {
    const sc = game.scenarios[i];
    const an = analyzeSnap(snapSetup(fp, sc), { variants: 8 });
    if (an && an.bestId) continue;
    n++;
    const rep = replaceSnap(game, i, FIRST_PERSON);
    if (!rep || !rep.analysis || !rep.analysis.bestId) return false;
    if (game.scenarios.some((o, k) => k !== i && o.concept === rep.concept)) return false;
    if (rep.down !== sc.down || rep.togo !== sc.togo || rep.los !== sc.los) return false;
  }
  return n > 0;
}

const HOLDS = { protectionCalls: callsHold, differentMike: mikeHolds, firstPersonKeyless: (game, i, an) => kindOf(an) === "none" && keylessHolds(game) };
const LIKELY = { protectionCalls: (f) => f.kind === "calls", differentMike: (f) => f.mike, firstPersonKeyless: (f) => f.kind === "none" };

// Builds the Daily and returns the concept of the snap that holds, or null.
// With no `slot`, every snap of the Daily is tried.
function confirm({ pin, book, dateKey, slot = null, seed = null }) {
  const game = build(book, dateKey);
  const fp = withOptions(game, CALLS);
  for (let i = 0; i < game.scenarios.length; i++) {
    const sc = game.scenarios[i];
    if (slot !== null && (i !== slot || sc.seed !== seed)) continue;
    if (pin === "protectionCalls" && !pressure(sc.coverage)) continue;
    const an = analyzeSnap(snapSetup(fp, sc), { variants: 8 });
    if (kindOf(an) && HOLDS[pin](game, i, an)) return sc.concept;
  }
  return null;
}

export const LOST_KEY_TASKS = { lostLook: look, lostConfirm: confirm };

// ------------------------------------------------------------ the search

// Shared by the pins searched in one run: each round is looked at once.
export function lostKeys(pool, log = () => {}) {
  const rounds = [];
  const tally = new Map();
  const lane = "lost";

  async function lookRound(r) {
    if (r > 0 && !(await round(r - 1))) return null;
    const dull = [...tally].filter(([, [tried, lost]]) => tried >= SEARCH.known && !lost).map(([k]) => k).sort();
    const tasks = [];
    for (let k = 0; k < SEARCH.round; k += SEARCH.chunk) tasks.push({ from: r * SEARCH.round + k, to: r * SEARCH.round + k + SEARCH.chunk, dull });
    const parts = await pool.map("lostLook", tasks, lane);
    if (parts.some((p) => !p)) return null;
    for (const p of parts) {
      for (const [k, [tried, lost]] of Object.entries(p.seen)) {
        const t = tally.get(k) || [0, 0];
        tally.set(k, [t[0] + tried, t[1] + lost]);
      }
    }
    const found = parts.flatMap((p) => p.found);
    if (r % 5 === 4) log(`  looked through the draws of ${(r + 1) * SEARCH.round} Dailies`);
    return found;
  }
  const round = (r) => (rounds[r] ||= lookRound(r));

  // Up to `want` [book, dateKey, concept], one a Daily. Within a round a
  // book not yet taken goes first.
  return async function find(pin, want) {
    const out = [];
    const has = (f) => out.some(([b, d]) => b === f.book && d === f.dateKey);
    for (let r = 0; r < SEARCH.rounds && out.length < want; r++) {
      const found = await round(r);
      if (!found) break;
      const likely = found.filter(LIKELY[pin]);
      const taken = (f) => out.some(([b]) => b === f.book);
      const order = [...likely.filter((f) => !taken(f)), ...likely.filter(taken)];
      // Checked a fixed few at a time, so which are taken doesn't hang on the thread count.
      for (let k = 0; k < order.length && out.length < want; k += SEARCH.batch) {
        const batch = order.slice(k, k + SEARCH.batch).filter((f) => !has(f));
        const got = await pool.map("lostConfirm", batch.map((f) => ({ ...f, pin })), pin);
        const held = batch.map((f, j) => ({ ...f, concept: got[j] })).filter((f) => f.concept);
        while (held.length && out.length < want) {
          const j = Math.max(0, held.findIndex((f) => !taken(f)));
          const [f] = held.splice(j, 1);
          if (!has(f)) out.push([f.book, f.dateKey, f.concept]);
        }
      }
    }
    if (out.length < want) {
      // Too few from the rush alone: key whole Dailies in full, which also
      // finds snaps lost only at other snap moments or to interceptions.
      const list = Array.from({ length: SEARCH.whole }, (_, i) => dailyAt(i)).filter(([book, dateKey]) => !has({ book, dateKey }));
      await pool.inOrder("lostConfirm", list.map(([book, dateKey]) => ({ pin, book, dateKey })), (concept, k) => {
        if (concept) out.push([...list[k], concept]);
        return out.length >= want;
      }, { lane: pin });
    }
    return out;
  };
}
