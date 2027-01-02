import { createRng } from "./rng.js";
import { ROAD_CROWD_NOISE } from "./knobs.js";
import { clamp } from "./geom.js";
import { HASH_LEFT, HASH_RIGHT, CENTER_X, GOAL_OPP } from "./field.js";
import { PACKAGES, CONCEPTS, checkReleaser, fitPlayName } from "./offense.js";
import { pickBookPlay, bookSetup, bookPackages, bookConceptName, isClockStatic } from "./playbooks.js";
import { COVERAGES, FAMILY_NAMES, leanCoverage } from "./defense.js";
import { createSnap, command, step, autoThrowType } from "./engine.js";
import { gradeSnap, passerRating, dayGrade } from "./grading.js";
import { analyzeSnap } from "./oracle.js";
import { awaitCheckKey } from "./check-track.js";
import { keyHasAnswer } from "./key-answer.js";
import { nflScores } from "./scores.js";
import { sin, cos } from "./math.js";
import { dailyPlan, slotReserves } from "./daily-plan.js";
import { momentLean, momentAir } from "./daily-moments.js";
import { dailyPlay, dailyPackage, dailyBookSetup, dailyCoverages, RARE_RUN_CREDIBILITY, rareYards } from "./daily-plays.js";
import { dailyTip } from "./daily-tips.js";

// Defensive tendencies by situation. These are the honest odds the HUD shows
// (the "their coverage here" bars) and the distribution the defense draws from.
export function tendencies(sit, knobs) {
  const w = {
    cover3: 22, cover1: 15, cover2: 9, tampa2: 5, twoMan: 4, cover4: 14, cover6: 8,
    cover0: 2, cover1Blitz: 6, fireZone: 6, simPressure: 4,
    cover3Match: 8, palms: 5, cover1Dog: 3,
  };
  const { down, togo, los } = sit;
  if (down === 3 && togo >= 7) Object.assign(w, { cover1Dog: 6, cover3Match: 10, twoMan: 11, cover0: 5, fireZone: 10, simPressure: 9, cover1Blitz: 9, cover3: 14, cover4: 12, cover1: 9 });
  if (down >= 3 && togo <= 3) Object.assign(w, { cover0: 9, cover1: 22, cover1Blitz: 13, fireZone: 6, cover4: 8, cover2: 5, cover1Dog: 8, palms: 3 });
  if (down === 1) Object.assign(w, { cover3: 28, cover1: 18 });
  if (los >= 80) Object.assign(w, { cover0: 7, cover1: 22, cover1Blitz: 10, twoMan: 9, cover3: 12, cover4: 12 });
  const pressureScale = knobs.blitzRate / 0.28;
  for (const k of Object.keys(w)) if (COVERAGES[k].pressure || COVERAGES[k].fake) w[k] *= pressureScale;
  // A planned Daily snap's moment leans the defense (daily-moments.js).
  const lean = sit.moment ? momentLean(sit) : null;
  if (lean) for (const [k, v] of leanCoverage(Object.entries(w), lean)) w[k] = v;
  const total = Object.values(w).reduce((a, b) => a + b, 0);
  const calls = Object.entries(w).map(([k, v]) => [k, v / total]);
  const fam = {};
  let blitz = 0;
  let sim = 0;
  for (const [k, p] of calls) {
    const f = COVERAGES[k].family;
    const name = FAMILY_NAMES[f === "FZ" ? "C3" : f];
    fam[name] = (fam[name] || 0) + p;
    if (COVERAGES[k].pressure) blitz += p;
    if (COVERAGES[k].fake) sim += p;
  }
  const families = Object.entries(fam).sort((a, b) => b[1] - a[1]);
  return { calls, families, blitz, sim, normal: 1 - blitz - sim };
}

function pickPackage(rng, sit) {
  const { down, togo, los } = sit;
  let pool = PACKAGES;
  if (sit.daily) pool = PACKAGES.filter((p) => CONCEPTS[p.p1].family !== "run");
  if (down >= 3 && togo <= 4) pool = PACKAGES.filter((p) => ["stick", "slantFlat", "mesh", "smash"].includes(p.p1));
  else if (down >= 3 && togo >= 8) pool = PACKAGES.filter((p) => ["dagger", "yCross", "flood", "drive", "smash", "verts"].includes(p.p1));
  else if (los >= 82) pool = PACKAGES.filter((p) => ["slantFlat", "smash", "mesh", "flood", "stick"].includes(p.p1));
  if (!pool.length) pool = PACKAGES;
  return rng.pick(pool);
}

// The kill tip names a coverage the kill beats and the called play doesn't.
const BEAT_TERMS = ["Cover 0", "Cover 1", "Cover 2", "Cover 3", "Cover 4", "man", "zone", "blitz", "single-high"];
function beatsTerms(c) {
  const t = (c.beats || "").toLowerCase();
  return BEAT_TERMS.filter((term) => t.includes(term.toLowerCase()));
}

// A planned snap's tip comes from daily-tips.js, but its seed is drawn after
// this one, so these moments still spend a roll here as they always have.
const TIP_ROLL_MOMENTS = new Set(["backedUp", "shortField", "redZone", "beforeHalf", "twoMinute", "sealWin"]);

function coachTip(rng, sit, tend, pkg) {
  if (sit.moment && TIP_ROLL_MOMENTS.has(sit.moment.id) && rng.chance(0.5)) return rng.pick([null]);
  const top = tend.families[0];
  const base = beatsTerms(CONCEPTS[pkg.p1]);
  const killOnly = beatsTerms(CONCEPTS[pkg.p2]).filter((t) => !base.includes(t));
  const killName = pkg.book ? bookConceptName(pkg.book, pkg.p2, { formation: pkg.formation }) : fitPlayName(CONCEPTS[pkg.p2].name, { formation: pkg.formation });
  const tips = [
    `They love ${top[0]} here: ${Math.round(top[1] * 100)}% of the time.`,
    tend.blitz > 0.22 ? `Watch for pressure: they bring it ${Math.round(tend.blitz * 100)}% of the time in this spot.` : null,
    tend.sim > 0.06 ? "They like to show six and drop out. Count who's really coming." : null,
    killOnly.length ? `If it's ${killOnly[0]}, don't be afraid to kill to ${killName}.` : null,
    sit.down === 3 ? `It's 3rd and ${Math.round(sit.togo)}: get it past the sticks.` : null,
    sit.los >= 65 && sit.los < 75
      ? "In field-goal range. Don't take a sack."
      : sit.los >= 62 && sit.los < 65
        ? `${65 - Math.round(sit.los)} ${65 - Math.round(sit.los) === 1 ? "yard" : "yards"} to field-goal range. Don't take a sack.`
        : null,
  ].filter(Boolean);
  return rng.pick(tips);
}

// Weather: wind in yd/s (x across, y downfield, + is toward their end zone),
// rain and snow. December in the NFL means some of each.
export function rollWeather(rng) {
  const kind = rng.weighted([["clear", 52], ["wind", 22], ["rain", 15], ["snow", 11]]);
  const mph = kind === "clear" ? rng.range(0, 6) : kind === "wind" ? rng.range(12, 24) : rng.range(4, 14);
  const ang = rng.range(0, Math.PI * 2);
  const speed = mph * 0.4889; // mph to yd/s
  return { kind, mph: Math.round(mph), wind: { x: cos(ang) * speed, y: sin(ang) * speed } };
}

export function buildScenario(rng, sit, knobs, opts = {}) {
  const tend = tendencies(sit, knobs);
  const pkg = opts.package || (opts.book ? pickBookPlay(rng, opts.book, sit, opts.used) : pickPackage(rng, sit));
  const coverage = opts.coverage || rng.weighted(tend.calls);
  const dir = opts.dir || (rng.chance(0.5) ? 1 : -1);
  const clockStatic = !!(sit && sit.situationCall && isClockStatic(sit, sit.situationCall));
  const sc = {
    ...sit,
    formation: pkg.formation,
    concept: pkg.p1,
    kill: pkg.p2,
    coverage,
    dir,
    tendencies: tend,
    tip: coachTip(rng, sit, tend, pkg),
    book: pkg.book || null,
    play: pkg.play || null,
    ...(clockStatic ? { motion: null, snapCount: 1 } : null),
    seed: rng.int(1, 1073741824), // 2^30
    weather: sit.weather || null,
  };
  // `opts.drawn`: the odds the coverage was drawn from.
  if (sit.moment) sc.tip = dailyTip(sc, opts.drawn);
  return sc;
}

function hashFor(rng) {
  return rng.pick([HASH_LEFT, CENTER_X, HASH_RIGHT, HASH_LEFT, HASH_RIGHT]);
}

// ---------------------------------------------------------------- modes

export function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function dailyNumber(key) {
  const start = Date.UTC(2026, 11, 8);
  const [y, m, d] = key.split("-").map(Number);
  return Math.round((Date.UTC(y, m - 1, d) - start) / 86400000) + 1;
}

// QB1 has one mode: the Daily Five, the same five situations for everyone
// who picked the same playbook that day.
export const DAILY_DRAW = 2;
export function createGame(mode, knobs, options = {}) {
  const seedKey = `daily:${options.dateKey || todayKey()}`;
  const rng = createRng(seedKey);
  // Home or road: a coin flip seeded by the date alone, the same for every
  // player and playbook that day. Road games are loud (silent counts).
  const road = createRng(`${seedKey}:venue`).chance(0.5);
  const game = {
    mode: "daily",
    knobs: road ? { ...knobs, crowdNoise: ROAD_CROWD_NOISE } : knobs,
    road,
    seedKey,
    rng,
    snaps: [],
    stats: { att: 0, comp: 0, yds: 0, td: 0, ints: 0, sacks: 0 },
    index: 0,
    over: false,
    options,
    total: 5,
  };
  if (options.prebuilt) {
    game.scenarios = options.prebuilt.scenarios;
    game.weather = options.prebuilt.weather;
    return game;
  }
  game.scenarios = [];
  game.weather = rollWeather(rng);
  // `firstOnly` builds the first snap alone, so play can start while
  // addDailySnap builds the rest from the same draw.
  const upTo = options.firstOnly ? 1 : game.total;
  while (game.scenarios.length < upTo) addDailySnap(game);
  return game;
}

const QUARTERS = ["Q1", "Q2", "Q3", "Q4"];

// The Daily's next snap, drawn after the ones already built: building them
// one at a time gives the same five as building them together.
export function addDailySnap(game) {
  const rng = game.rng;
  const i = game.scenarios.length;
  const plan = dailyPlan(game.seedKey.slice(6), game.options.playbook);
  if (plan && i < plan.slots.length) {
    const slot = plan.slots[i];
    const sit = { daily: true, weather: game.weather, ...slot.situation, moment: slot.moment };
    // The draw is the same whatever the page calls things or plays with.
    const { terminology, snapOptions, ...options } = game.options;
    game.scenarios.push(plannedSnap({ ...game, options }, createRng(`${game.seedKey}:${plan.book}:${i}:draw`), sit, slot, slot, slotReserves(plan, i), game.scenarios, null, laterConcepts(plan, i)));
    return game.scenarios[i];
  }
  const down = rng.weighted([[1, 3], [2, 3], [3, 4]]);
  const togo = down === 1 ? 10 : down === 2 ? rng.int(3, 10) : rng.weighted([[rng.int(1, 3), 3], [rng.int(4, 7), 3], [rng.int(8, 13), 3]]);
  const los = rng.int(18, 78);
  const ballX = hashFor(rng);
  const quarter = i >= 3 ? "Q4" : rng.pick(QUARTERS);
  const clock = `${rng.int(1, 14)}:${String(rng.int(0, 59)).padStart(2, "0")}`;
  // Preserve game.rng consumption so the score draw does not re-roll play selection.
  rng.int(-10, 10);
  const { us, them, margin } = nflScores(createRng(`${game.seedKey}:score:${i}:${quarter}:${clock}`), { quarter, clock, maxMargin: 10 });
  const sit = { daily: true, weather: game.weather, down, togo, los, ballX, quarter, clock, score: margin, us, them };
  sit.runCredibility = rng.range(0.25, 0.95);
  game.scenarios.push(designedSnap(game, rng, sit, game.scenarios));
  return game.scenarios[i];
}

// A game playing with its own player options (gameOptions.snapOptions, as
// first person does) replaces a Daily snap that has no answer under them.
// The replacement is drawn the way the Daily draws, in the same situation,
// from the date, the book and the slot (so every such player gets the same
// one), and never repeats a concept already in that Daily. QB1's Daily never
// calls this.
export function replaceSnap(game, index, snapOptions) {
  const sc = game.scenarios[index];
  const { daily, weather, down, togo, los, ballX, quarter, clock, score, us, them, runCredibility } = sc;
  const sit = { daily, weather, down, togo, los, ballX, quarter, clock, score, us, them, runCredibility };
  const rng = createRng(`${game.seedKey}:${game.options.playbook}:${index}:options`);
  const others = game.scenarios.filter((_, i) => i !== index);
  const withOptions = { ...game, options: { ...game.options, snapOptions } };
  const plan = sc.moment ? dailyPlan(game.seedKey.slice(6), game.options.playbook) : null;
  if (plan && plan.slots[index]) {
    const slot = plan.slots[index];
    const planned = { ...sit, ...(sc.stopClock ? { stopClock: true } : null), moment: sc.moment };
    const held = dailyPlay(plan.book, sc.concept) ? { concept: sc.concept, formation: sc.formation, kill: sc.kill } : slot;
    return plannedSnap(withOptions, rng, planned, slot, held, [slot, ...slotReserves(plan, index, true)], others, sc.coverage, laterConcepts(plan, index));
  }
  return designedSnap(withOptions, rng, sit, others);
}

// A planned snap (daily-plan.js): the concept and the situation hold while
// coverage and seed are drawn again. A few tries for a clear key, then the
// best fair one seen, then a few more against only the coverages the concept
// beats. Failing all that, the same with up to two reserves (`fallback`
// "reserve"), and last the original draw in the same situation, which keeps
// off the concepts planned for later slots (`later`) and is marked
// "lastResort" unless that draw marked a step of its own. The fairness
// tests are designedSnap's and never relax. `options.drawCap` counts the
// analyses spent before that last resort.
//
// Where the moment asks for a throw downfield (`air`), a shorter answer is
// only kept in hand, and the draw gets one more try to find a longer one.
// The same goes for a rare play's answer worth fewer yards than it asks.
//
// A replacement (`avoid` is the coverage it replaces) keeps to its own
// reserves, so two drawn at once can't take the same concept; with none
// left it holds its concept longer before the last resort.
// Draws a planned snap spends looking for a clear key.
export const PLAN_TRIES = { tries: 6, quick: 8 };
const PLAN_NARROW_TRIES = 3;
const PLAN_HELD_TRIES = 12;
const PLAN_RESERVES = 2;

const laterConcepts = (plan, i) => plan.slots.slice(i + 1).map((s) => s.concept);

function plannedSnap(game, rng, sit, slot, first, reserves, existing, avoid = null, later = []) {
  const book = game.options.playbook;
  let budget = game.options.drawCap ?? MAX_TRIES;
  const seen = existing.map((e) => e.coverage);
  if (avoid) seen.push(avoid);
  const tend = tendencies(sit, game.knobs);
  const air = momentAir(sit);
  const calls = [first, ...reserves.filter((c) => c.concept !== first.concept && !existing.some((e) => e.concept === c.concept)).slice(0, PLAN_RESERVES)];
  for (const call of calls) {
    const play = dailyPlay(book, call.concept);
    const pkg = dailyPackage(book, call);
    const here = play.rare ? { ...sit, runCredibility: RARE_RUN_CREDIBILITY } : sit;
    const fallback = call.concept === slot.concept ? null : "reserve";
    const yards = rareYards(play);
    const draw = (narrow) => {
      budget--;
      const drawn = dailyCoverages(tend.calls, play, here, seen, narrow);
      const coverage = rng.weighted(drawn);
      const sc = buildScenario(rng, here, game.knobs, { package: pkg, coverage, dir: slot.dir, drawn });
      sc.formationRepeat = existing.some((e) => e.formation === sc.formation);
      sc.analysis = analyzeSnap(snapSetup(game, sc), { variants: 8 });
      if (!keyHasAnswer(sc.analysis) || (sc.analysis.inMotion && !keyHasAnswer(sc.analysis.inMotion)) || !onlyThrowCaught(game, sc)) return null;
      sc.fallback = fallback;
      return sc;
    };
    let best = null;
    let bestRank = 0;
    let tries = play.type === "quick" ? PLAN_TRIES.quick : PLAN_TRIES.tries;
    const picky = air !== null || yards > 0;
    let extra = picky;
    for (let k = 0; k < tries && budget > 0; k++) {
      const sc = draw(false);
      if (!sc) continue;
      const short = (air !== null && sc.analysis.reads[0].air < air) || (yards > 0 && sc.analysis.reads[0].ypa < yards);
      if (sc.analysis.clear && !short) return sc;
      if (short && extra) {
        extra = false;
        tries++;
      }
      const rank = !picky ? 0 : (short ? 0 : 2) + (sc.analysis.clear ? 1 : 0);
      if (!best || rank > bestRank || (rank === bestRank && sc.analysis.reads[0].value > best.analysis.reads[0].value)) [best, bestRank] = [sc, rank];
    }
    if (best) return best;
    const narrow = avoid && call === calls[calls.length - 1] ? PLAN_HELD_TRIES : PLAN_NARROW_TRIES;
    for (let k = 0; k < narrow && budget > 0; k++) {
      const sc = draw(true);
      if (sc) return sc;
    }
    if (budget <= 0) break;
  }
  const sc = designedSnap(game, rng, sit, existing, later);
  // The last resort draws from the situation's own odds.
  sc.tip = dailyTip(sc, tend.calls);
  if (!sc.fallback) sc.fallback = "lastResort";
  return sc;
}

// Fourth quarter, under five minutes, within one score: the voices and the
// crowd turn it up.
export function lateClose(scenario) {
  if (scenario.quarter !== "Q4" || !scenario.clock) return false;
  const minutes = Number(scenario.clock.split(":")[0]);
  return minutes < 5 && Math.abs(scenario.score || 0) <= 8;
}

// Daily snaps are rerolled until the simulation agrees there is one clearly
// best read, and the five snaps don't repeat a concept. Six designs to find
// a clear key; after that the best answerable one so far, or more draws until
// there is one. Every Daily snap has an answer the player can reach, and one
// worth throwing: at least what a clear key needs (oracle.js), so a right
// read isn't a shovel for no gain on third and one.
//
// A Daily can't fail to build. A book can run out of concepts worth throwing
// in a situation (third and long, with the ones that work already used), so
// past the cap the draw relaxes in a fixed order and the snap records which
// step it took (`scenario.fallback`):
//   "newCoverage"  a concept may come back, against a coverage it hasn't seen that day
//   "anyCoverage"  a concept may come back against any coverage
//   "knownGood"    the book's plays in a fixed order (quick game first) against
//                  the situation's coverages, until one is keyed and worth it
//   "bestKeyed"    the best keyed snap seen, worth it or not (never expected)
//   "unkeyed"      nothing keyed at all (never expected; logged)
// Every step is deterministic from the Daily's seed.
const CLEAR_TRIES = 6;
const MAX_TRIES = 200;

const KNOWN_GOOD_SEEDS = 4;

// When the answer is a single throw whatever the player does (the shovel's
// flip, at a fixed step), the design check makes it, the way a player
// would, and the snap is drawn again if it isn't caught: no Daily snap's
// answer can't be completed.
function onlyThrowCaught(game, sc) {
  const s = createSnap({ ...snapSetup(game, sc), playClock: 20 });
  const rd = sc.analysis.reads[0];
  if (!s.drop.shovel || !s.byId[rd.id] || s.byId[rd.id].routeKey !== "shovel") return true;
  s.analysis = sc.analysis;
  command(s, { type: "set" });
  for (let h = 0; h < s.snapCount && s.phase === "presnap"; h++) {
    command(s, { type: "hut" });
    for (let i = 0; i < 9; i++) step(s);
  }
  for (let i = 0; i < 900 && s.phase === "presnap"; i++) step(s);
  let thrown = false;
  for (let i = 0; i < 2400 && s.phase !== "dead"; i++) {
    if (!thrown && s.phase === "live" && s.t >= rd.idealT) thrown = command(s, { type: "throw", id: rd.id, throwType: autoThrowType(s, s.byId[rd.id]) });
    step(s);
  }
  return !!s.result && s.result.kind === "complete";
}

// `later`: concepts a planned Daily still means to call today. They count as
// taken, and nothing else here reads them.
function designedSnap(game, rng, sit, existing, later = []) {
  const cap = game.options.drawCap ?? MAX_TRIES;
  let fallback = null;
  let bestKeyed = null;
  let last = null;
  const keyed = (sc) => sc.analysis && sc.analysis.bestId;
  // A snap taken in jet motion has its own key (oracle.js inMotion): it needs an answer too.
  const inMotionWorth = (sc) => !sc.analysis.inMotion || keyHasAnswer(sc.analysis.inMotion);
  // A Daily's answer passes the answer tests (key-answer.js keyHasAnswer: worth enough, a good throw on its fresh study, no read out-valuing it on the numbers the card shows).
  const worth = (sc) => keyHasAnswer(sc.analysis) && inMotionWorth(sc) && onlyThrowCaught(game, sc);
  const keep = (sc) => {
    last = sc;
    if (keyed(sc) && (!bestKeyed || sc.analysis.reads[0].value > bestKeyed.analysis.reads[0].value)) bestKeyed = sc;
  };
  const analyze = (sc) => {
    // A formation they've already seen today is easier for them to read.
    sc.formationRepeat = existing.some((e) => e.formation === sc.formation);
    sc.analysis = analyzeSnap(snapSetup(game, sc), { variants: 8 });
    keep(sc);
    return sc;
  };
  const taken = later.length ? [...existing, ...later.map((concept) => ({ concept }))] : existing;
  const steps = [
    [null, (sc) => taken.some((e) => e.concept === sc.concept)],
    ["newCoverage", (sc) => taken.some((e) => e.concept === sc.concept && e.coverage === sc.coverage)],
    ["anyCoverage", () => false],
  ];
  for (const [name, repeats] of steps) {
    for (let attempt = 0; attempt < cap; attempt++) {
      if (!name && attempt >= CLEAR_TRIES && fallback) return fallback;
      const used = { trick: existing.some((e) => e.play && e.play.type === "trick") };
      const sc = buildScenario(rng, sit, game.knobs, { book: game.options.playbook, used });
      if (repeats(sc)) continue;
      analyze(sc);
      // No answer the player can get out before the rush, whenever he snaps: not a Daily snap.
      if (!worth(sc)) continue;
      sc.fallback = name;
      if (!name && !sc.analysis.clear) {
        if (!fallback || sc.analysis.reads[0].value > fallback.analysis.reads[0].value) fallback = sc;
        continue;
      }
      return sc;
    }
    if (fallback) return fallback;
  }
  // The book's own plays, in a fixed order, against what this situation calls.
  const tend = tendencies(sit, game.knobs);
  const coverages = [...tend.calls].sort((a, b) => b[1] - a[1]).map(([k]) => k);
  for (let k = 0; k < KNOWN_GOOD_SEEDS; k++) {
    for (const pkg of bookPackages(game.options.playbook)) {
      for (const coverage of coverages) {
        const sc = analyze(buildScenario(createRng(`${game.seedKey}:${game.options.playbook}:${existing.length}:known:${k}`), sit, game.knobs, { package: pkg, coverage }));
        if (worth(sc)) return Object.assign(sc, { fallback: "knownGood" });
      }
    }
  }
  if (bestKeyed) return Object.assign(bestKeyed, { fallback: "bestKeyed" });
  console.error(`Daily: no keyed design (${game.seedKey}, ${game.options.playbook}, snap ${existing.length + 1})`);
  return Object.assign(last, { fallback: "unkeyed" });
}

export function nextScenario(game) {
  return game.scenarios[game.index];
}

export function snapSetup(game, scenario) {
  return {
    seed: scenario.seed,
    knobs: game.knobs,
    los: scenario.los,
    ballX: scenario.ballX,
    dir: scenario.dir,
    down: scenario.down,
    togo: scenario.togo,
    formation: scenario.formation,
    concept: scenario.concept,
    kill: scenario.kill,
    coverage: scenario.coverage,
    terminology: game.options.terminology || "westCoast",
    weather: scenario.weather || null,
    runCredibility: scenario.runCredibility,
    opponent: scenario.opponent || null,
    auto: true,
    book: scenario.book ? (scenario.moment ? dailyBookSetup : bookSetup)(scenario.book, scenario.play, scenario.formation) : null,
    formationRepeat: !!scenario.formationRepeat,
    ...(scenario.snapCount != null ? { snapCount: scenario.snapCount } : null),
    ...(scenario.motion !== undefined ? { motion: scenario.motion } : null),
    ...(scenario.stopClock ? { stopClock: true } : null),
    // A play-action concept that keeps both backs in with nobody underneath
    // (CONCEPTS[...].checkRelease) is called with the back checking and
    // releasing on the checkdown (offense.js calledRoutes, "check").
    ...(CONCEPTS[scenario.concept] && CONCEPTS[scenario.concept].checkRelease && checkReleaser(scenario.concept, scenario.formation) ? { protection: "check" } : null),
    // The Daily: the right read thrown on time is never picked (engine.js).
    noPickOnRightRead: true,
    // Player-decision options a deeper game turns on (engine.js createSnap:
    // protectionCalls, scramble, fullCall). QB1's main game sets none.
    ...(game.options.snapOptions || null),
  };
}

// A down replayed after a delay of game (the Daily replays instead of using
// up a snap): five yards back, with a fresh seed so it is a new rep.
export function replayScenario(scenario) {
  // Inside its own 10 a planned snap gives up half the distance.
  const shift = scenario.moment && scenario.los < 10 ? -Math.floor(scenario.los / 2) : -5;
  const replays = (scenario.replays || 0) + 1;
  const los = clamp(scenario.los + shift, 1, GOAL_OPP - 1);
  const togo = clamp(Math.min(scenario.togo - shift, GOAL_OPP - los), 1, 99);
  const seed = (Math.imul((scenario.seed >>> 0) ^ 0x9e3779b9, 2654435761) + replays * 7919) >>> 0 || 1;
  return { ...scenario, los, togo, seed, replays, analysis: null, analysisPromise: null };
}

export function startSnap(game, scenario) {
  const s = createSnap(snapSetup(game, scenario));
  s.analysis = scenario.analysis || null;
  // (A key still being made can land after the snap.)
  if (!s.analysis || game.mode === "situation") awaitCheckKey(s);
  return s;
}

// The day's 0-100 grade so far, from its snaps' play grades (null before any).
export function gameGrade(game) {
  return dayGrade(game.snaps.map((s) => s.grade.play));
}

// Record a finished snap: stats, grade, and the next down and distance.
export function recordSnap(game, scenario, state) {
  const grade = gradeSnap(state);
  const r = state.result;
  const s = game.stats;
  if (!(scenario && scenario.isTwoPt)) {
    // (A pass wiped out by a flag is no attempt.)
    if (state.throwInfo && r.kind !== "penalty") s.att += 1;
    if (r.kind === "complete") {
      s.comp += 1;
      s.yds += r.yards;
      if (r.td) s.td += 1;
    }
    if (r.kind === "int") s.ints += 1;
    if (r.kind === "sack") s.sacks += 1;
  }
  const entry = {
    scenario,
    result: r,
    grade,
    coverage: grade.coverage,
    concept: fitPlayName(CONCEPTS[state.concept].name, { formation: state.formation, motion: state.motionMan ? state.motionType : null }),
  };
  const gained = ["complete", "run", "scramble"].includes(r.kind) ? r.yards : 0;
  entry.firstDown = !r.td && gained >= scenario.togo;
  game.snaps.push(entry);
  game.index += 1;
  if (game.index >= game.total) game.over = true;
  game.rating = passerRating(s);
  return entry;
}
