import { createRng } from "./rng.js";
import { clamp } from "./geom.js";
import { HASH_LEFT, HASH_RIGHT, CENTER_X, GOAL_OPP } from "./field.js";
import { PACKAGES, CONCEPTS } from "./offense.js";
import { pickBookPlay, bookSetup } from "./playbooks.js";
import { COVERAGES, FAMILY_NAMES } from "./defense.js";
import { createSnap } from "./engine.js";
import { gradeSnap, passerRating } from "./grading.js";
import { analyzeSnap } from "./oracle.js";

// Defensive tendencies by situation. These are the honest odds the HUD shows
// (the "their coverage here" bars) and the distribution the defense draws from.
export function tendencies(sit, knobs) {
  const w = {
    cover3: 22, cover1: 15, cover2: 9, tampa2: 5, twoMan: 4, cover4: 14, cover6: 8,
    cover0: 2, cover1Blitz: 6, fireZone: 6, simPressure: 4,
    cover3Match: 8, palms: 5, cover1Dog: 3,
  };
  const { down, togo, los, twoMinute } = sit;
  if (down === 3 && togo >= 7) Object.assign(w, { cover1Dog: 6, cover3Match: 10, twoMan: 11, cover0: 5, fireZone: 10, simPressure: 9, cover1Blitz: 9, cover3: 14, cover4: 12, cover1: 9 });
  if (down >= 3 && togo <= 3) Object.assign(w, { cover0: 9, cover1: 22, cover1Blitz: 13, fireZone: 6, cover4: 8, cover2: 5, cover1Dog: 8, palms: 3 });
  if (down === 1) Object.assign(w, { cover3: 28, cover1: 18 });
  if (los >= 80) Object.assign(w, { cover0: 7, cover1: 22, cover1Blitz: 10, twoMan: 9, cover3: 12, cover4: 12 });
  if (twoMinute) Object.assign(w, { cover2: 15, tampa2: 8, cover4: 16, cover6: 12, cover0: 1, cover1Blitz: 3, fireZone: 4 });
  const pressureScale = knobs.blitzRate / 0.28;
  for (const k of Object.keys(w)) if (COVERAGES[k].pressure || COVERAGES[k].fake) w[k] *= pressureScale;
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
  const { down, togo, los, twoMinute } = sit;
  let pool = PACKAGES;
  if (sit.daily) pool = PACKAGES.filter((p) => CONCEPTS[p.p1].family !== "run");
  if (down >= 3 && togo <= 4) pool = PACKAGES.filter((p) => ["stick", "slantFlat", "mesh", "smash"].includes(p.p1));
  else if (down >= 3 && togo >= 8) pool = PACKAGES.filter((p) => ["dagger", "yCross", "flood", "drive", "smash", "verts"].includes(p.p1));
  else if (los >= 82) pool = PACKAGES.filter((p) => ["slantFlat", "smash", "mesh", "flood", "stick"].includes(p.p1));
  else if (twoMinute) pool = PACKAGES.filter((p) => !CONCEPTS[p.p1].family.includes("playaction") && CONCEPTS[p.p1].family !== "run");
  else if (sit.fourMinute) pool = PACKAGES.filter((p) => ["zoneRead", "rpo", "slantFlat", "stick", "curlFlat", "paBoot"].includes(p.p1));
  if (!pool.length) pool = PACKAGES;
  return rng.pick(pool);
}

// The kill tip names a coverage the kill beats and the called play doesn't.
const BEAT_TERMS = ["Cover 0", "Cover 1", "Cover 2", "Cover 3", "Cover 4", "man", "zone", "blitz", "single-high"];
function beatsTerms(c) {
  const t = (c.beats || "").toLowerCase();
  return BEAT_TERMS.filter((term) => t.includes(term.toLowerCase()));
}

function coachTip(rng, sit, tend, pkg) {
  const top = tend.families[0];
  const base = beatsTerms(CONCEPTS[pkg.p1]);
  const killOnly = beatsTerms(CONCEPTS[pkg.p2]).filter((t) => !base.includes(t));
  const tips = [
    `They love ${top[0]} here: ${Math.round(top[1] * 100)}% of the time.`,
    tend.blitz > 0.22 ? `Watch for pressure: they bring it ${Math.round(tend.blitz * 100)}% of the time in this spot.` : null,
    tend.sim > 0.06 ? "They like to show six and drop out. Count who's really coming." : null,
    killOnly.length ? `If it's ${killOnly[0]}, don't be afraid to kill to ${CONCEPTS[pkg.p2].name}.` : null,
    sit.down === 3 ? `It's 3rd and ${Math.round(sit.togo)}: get it past the sticks.` : null,
    sit.los >= 62 && sit.los < 75 ? `${Math.max(1, 65 - Math.round(sit.los))} yards to field-goal range. Don't take a sack.` : null,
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
  return { kind, mph: Math.round(mph), wind: { x: Math.cos(ang) * speed, y: Math.sin(ang) * speed } };
}

export function buildScenario(rng, sit, knobs, opts = {}) {
  const tend = tendencies(sit, knobs);
  const pkg = opts.package || (opts.book ? pickBookPlay(rng, opts.book, sit, opts.used) : pickPackage(rng, sit));
  const coverage = opts.coverage || rng.weighted(tend.calls);
  const dir = opts.dir || (rng.chance(0.5) ? 1 : -1);
  return {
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
    seed: rng.int(1, 2 ** 30),
    weather: sit.weather || null,
  };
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

export function createGame(mode, knobs, options = {}) {
  const seedKey = mode === "daily" ? `daily:${options.dateKey || todayKey()}` : `${mode}:${options.seed ?? Math.floor(Math.random() * 1e9)}`;
  const rng = createRng(seedKey);
  const game = {
    mode,
    knobs,
    rng,
    seedKey,
    snaps: [],
    stats: { att: 0, comp: 0, yds: 0, td: 0, ints: 0, sacks: 0, score: 0 },
    index: 0,
    over: false,
    options,
  };
  if (mode === "daily" && options.prebuilt) {
    game.total = 5;
    game.scenarios = options.prebuilt.scenarios;
    game.weather = options.prebuilt.weather;
  } else if (mode === "daily") {
    game.total = 5;
    game.scenarios = [];
    const quarters = ["Q1", "Q2", "Q3", "Q4"];
    game.weather = rollWeather(rng);
    for (let i = 0; i < 5; i++) {
      const down = rng.weighted([[1, 3], [2, 3], [3, 4]]);
      const togo = down === 1 ? 10 : down === 2 ? rng.int(3, 10) : rng.weighted([[rng.int(1, 3), 3], [rng.int(4, 7), 3], [rng.int(8, 13), 3]]);
      const los = rng.int(18, 78);
      const sit = { daily: true, weather: game.weather, down, togo, los, ballX: hashFor(rng), quarter: i >= 3 ? "Q4" : rng.pick(quarters), clock: `${rng.int(1, 14)}:${String(rng.int(0, 59)).padStart(2, "0")}`, score: rng.int(-10, 10) };
      sit.runCredibility = rng.range(0.25, 0.95);
      game.scenarios.push(designedSnap(game, rng, sit, game.scenarios));
    }
  } else if (mode === "twoMinute") {
    game.drive = { los: 25, down: 1, togo: 10, ballX: CENTER_X, clock: options.clock ?? 120, timeouts: 3, defTimeouts: 0, need: options.need || "TD", points: 0, runCred: 0.35, clockRunning: false };
  } else if (mode === "fourMinute") {
    // Protect a four-point lead: keep the ball, keep it in bounds, bleed the clock.
    game.drive = { los: 30, down: 1, togo: 10, ballX: CENTER_X, clock: options.clock ?? 240, timeouts: 3, defTimeouts: 3, lead: 4, points: 0, runCred: 0.55, clockRunning: false };
  } else {
    game.drive = { los: 25 + rng.int(0, 40), down: 1, togo: 10, ballX: CENTER_X, runCred: 0.5 };
  }
  if (!game.weather) game.weather = options.weather || rollWeather(rng);
  return game;
}

// Daily snaps are rerolled until the simulation agrees there is one clearly
// best read, and the five snaps don't repeat a concept-coverage pair.
function designedSnap(game, rng, sit, existing) {
  let fallback = null;
  for (let attempt = 0; attempt < 6; attempt++) {
    const sc = buildScenario(rng, sit, game.knobs, { book: game.options.playbook });
    if (existing.some((e) => e.concept === sc.concept)) continue;
    sc.analysis = analyzeSnap(snapSetup(game, sc), { variants: 8 });
    if (!sc.analysis) continue;
    if (sc.analysis.clear) return sc;
    if (!fallback || (sc.analysis.reads[0]?.value ?? -9) > (fallback.analysis.reads[0]?.value ?? -9)) fallback = sc;
  }
  return fallback || buildScenario(rng, sit, game.knobs, { book: game.options.playbook });
}

export function nextScenario(game) {
  if (game.mode === "daily") return game.scenarios[game.index];
  const d = game.drive;
  const sit = { down: d.down, togo: d.togo, los: d.los, ballX: d.ballX, twoMinute: game.mode === "twoMinute", fourMinute: game.mode === "fourMinute", runCredibility: d.runCred, weather: game.weather };
  const opts = { book: game.options.playbook, used: { trick: d.trickUsed } };
  if (game.mode === "practice" && game.options.practice) Object.assign(opts, game.options.practice);
  const sc = buildScenario(game.rng, sit, game.knobs, opts);
  // A formation they've already seen this drive is easier for them to read.
  d.formations = d.formations || [];
  sc.formationRepeat = d.formations.includes(sc.formation);
  if (game.options.analyze !== false && !game.options.asyncAnalyze) sc.analysis = analyzeSnap(snapSetup(game, sc), { variants: 4 });
  return sc;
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
    mode: game.mode,
    terminology: game.options.terminology || "westCoast",
    weather: scenario.weather || null,
    runCredibility: scenario.runCredibility,
    opponent: scenario.opponent || null,
    replayed: !!scenario.replays,
    book: scenario.book ? bookSetup(scenario.book, scenario.play) : null,
    formationRepeat: !!scenario.formationRepeat,
  };
}

// A down replayed after a pre-snap flag (the Daily replays instead of using
// up a snap): marched off from the new spot with a fresh seed, so it is a new
// rep and not a rerun of the one that drew the flag.
export function replayScenario(scenario, result) {
  const shift = result.kind === "offside" ? 5 : -5;
  const replays = (scenario.replays || 0) + 1;
  const los = clamp(scenario.los + shift, 1, GOAL_OPP - 1);
  const togo = clamp(Math.min(scenario.togo - shift, GOAL_OPP - los), 1, 99);
  const seed = (Math.imul((scenario.seed >>> 0) ^ 0x9e3779b9, 2654435761) + replays * 7919) >>> 0 || 1;
  return { ...scenario, los, togo, seed, replays, analysis: null, analysisPromise: null };
}

export function startSnap(game, scenario) {
  const s = createSnap(snapSetup(game, scenario));
  s.analysis = scenario.analysis || null;
  return s;
}

// Record a finished snap: stats, grade, and the next down and distance.
export function recordSnap(game, scenario, state) {
  const grade = gradeSnap(state);
  const r = state.result;
  const s = game.stats;
  const attempt = state.throwInfo && !state.throwInfo.throwaway && r.kind !== "grounding";
  if ((attempt || (state.throwInfo && state.throwInfo.throwaway)) && r.kind !== "ineligible") s.att += 1;
  if (r.kind === "complete") {
    s.comp += 1;
    s.yds += r.yards;
    if (r.td) s.td += 1;
  }
  if (r.kind === "int") s.ints += 1;
  if (r.kind === "sack") s.sacks += 1;
  s.score += grade.total;
  const entry = { scenario, result: r, grade, coverage: grade.coverage, concept: CONCEPTS[state.concept].name };
  game.snaps.push(entry);
  game.index += 1;
  if (game.mode === "daily") {
    if (game.index >= game.total) game.over = true;
  } else advanceDrive(game, state, entry);
  game.rating = passerRating(s);
  return entry;
}

function playDuration(state) {
  return clamp(state.result.t ?? 4, 2, 12);
}

function advanceDrive(game, state, entry) {
  const sc = entry.scenario;
  if (sc.play && sc.play.type === "trick") game.drive.trickUsed = true;
  if (sc.formation) (game.drive.formations = game.drive.formations || []).push(sc.formation);
  const d = game.drive;
  const r = state.result;
  let gained = 0;
  let turnover = false;
  let lossOfDown = false;
  let clockStops = false;
  let free = false;
  switch (r.kind) {
    case "complete":
    case "scramble":
    case "run":
      gained = r.yards;
      clockStops = !!r.oob;
      break;
    case "sack":
      gained = r.yards;
      turnover = !!r.turnover;
      break;
    case "int":
      turnover = true;
      clockStops = true;
      break;
    case "grounding":
      gained = Math.min(-10, (state.throwInfo ? state.throwInfo.qb.y : d.los) - d.los);
      lossOfDown = true;
      clockStops = true;
      break;
    case "delay":
    case "falseStart":
    case "ineligible":
      gained = -5;
      free = true;
      clockStops = true;
      break;
    case "offside":
      gained = 5;
      free = true;
      clockStops = true;
      break;
    default:
      clockStops = true; // incomplete
  }
  if (isClockMode(game)) {
    d.clock = Math.max(0, d.clock - playDuration(state));
    d.clockRunning = !clockStops;
    entry.clockStops = clockStops;
    // Trailing defenses burn their timeouts to get the ball back.
    if (game.mode === "fourMinute" && d.clockRunning && d.defTimeouts > 0 && d.clock < 200) {
      d.defTimeouts -= 1;
      d.clockRunning = false;
      entry.defTimeout = true;
    }
  }
  // Run credibility: a run game that's working makes play-action and RPO fakes
  // bite harder; a drive of pure dropbacks lets linebackers sit.
  if (d.runCred !== undefined) {
    const ran = r.kind === "run" || (r.kind === "scramble" && state.drop.option);
    const gain = state.book ? state.book.mods.runCredGain || 1 : 1;
    if (ran) d.runCred = clamp(d.runCred + (gained >= 4 ? 0.14 * gain : -0.05), 0.15, 1);
    else if (state.throwInfo) d.runCred = clamp(d.runCred - 0.04, 0.15, 1);
    entry.runCred = d.runCred;
  }
  if (game.mode === "quick" && (r.td || d.los + gained >= GOAL_OPP || turnover)) {
    entry.drive = r.td || d.los + gained >= GOAL_OPP ? "Touchdown. New drive." : "Turnover. New drive.";
    return newDrive(game);
  }
  if (r.td || d.los + gained >= GOAL_OPP) {
    d.points = 7;
    entry.drive = game.mode === "fourMinute" ? "Touchdown: that ices it" : "TD";
    game.over = true;
    if (game.mode === "fourMinute") d.won = true;
    return;
  }
  if (turnover) {
    entry.drive = "Turnover";
    game.over = true;
    return;
  }
  d.los = clamp(d.los + gained, 1, 99);
  const endX = state.carrier ? state.byId[state.carrier].x : state.qb.x;
  d.ballX = clamp(endX, HASH_LEFT, HASH_RIGHT);
  if (free) {
    d.togo = Math.max(1, d.togo - gained);
  } else if (gained >= d.togo && !lossOfDown) {
    d.down = 1;
    d.togo = Math.min(10, GOAL_OPP - d.los);
    entry.firstDown = true;
  } else {
    d.down += 1;
    d.togo = Math.max(1, d.togo - (lossOfDown ? 0 : gained));
  }
  if (d.down > 4 && game.mode === "quick") {
    entry.drive = "Turnover on downs. New drive.";
    return newDrive(game);
  }
  if (d.down > 4) {
    entry.drive = "Turnover on downs";
    game.over = true;
    return;
  }
  if (isClockMode(game) && d.clock <= 0) clockOut(game, entry);
}

function newDrive(game) {
  const d = game.drive;
  Object.assign(d, { los: 20 + game.rng.int(0, 45), down: 1, togo: 10, ballX: CENTER_X, runCred: 0.5, formations: [], trickUsed: false });
}

const CLOCK_MODES = new Set(["twoMinute", "fourMinute"]);
export function isClockMode(game) {
  return CLOCK_MODES.has(game.mode);
}

function clockOut(game, entry) {
  const d = game.drive;
  d.clock = 0;
  game.over = true;
  game.endReason = game.mode === "fourMinute" ? "Victory formation: you ran out the clock" : "Time expired";
  if (entry) entry.drive = game.endReason;
  if (game.mode === "fourMinute") d.won = true;
}

// The game clock between plays: the walk back and the huddle (or the hurry
// to the line) come off when the next snap is set up; after that it runs in
// real time with the play clock. Returns false if time ran out.
export function startClock(game, runoffSeconds) {
  const d = game.drive;
  if (!d || !isClockMode(game) || !d.clockRunning) return true;
  d.clock -= runoffSeconds;
  if (d.clock <= 0) {
    clockOut(game);
    return false;
  }
  return true;
}

export function tickClock(game, playClockSeconds) {
  const d = game.drive;
  if (!d || !isClockMode(game) || !d.clockRunning || game.over) return true;
  d.clock -= playClockSeconds;
  if (d.clock <= 0) {
    clockOut(game);
    return false;
  }
  return true;
}

export function punt(game) {
  const d = game.drive;
  game.over = true;
  game.endReason = `Punted with ${Math.floor(d.clock / 60)}:${String(Math.round(d.clock % 60)).padStart(2, "0")} left`;
  return game.endReason;
}

export function spike(game) {
  const d = game.drive;
  if (!d || !isClockMode(game) || d.down >= 4) return false;
  d.clock = Math.max(0, d.clock - 1);
  d.clockRunning = false;
  d.down += 1;
  if (d.clock <= 0) game.over = true;
  return true;
}

export function timeout(game) {
  const d = game.drive;
  if (!d || d.timeouts <= 0 || !d.clockRunning) return false;
  d.timeouts -= 1;
  d.clockRunning = false;
  return true;
}

export function fieldGoal(game) {
  const d = game.drive;
  const dist = GOAL_OPP - d.los + 17;
  const p = clamp(1.25 - dist / 62, 0.05, 0.98);
  const good = game.rng.chance(p);
  d.points = good ? 3 : 0;
  game.over = true;
  return { dist, good, p };
}
