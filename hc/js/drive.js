import { createRng } from "../../qb/js/sim/rng.js";
import { HASH_LEFT, HASH_RIGHT, CENTER_X } from "../../qb/js/sim/field.js";
import { clamp } from "../../qb/js/sim/geom.js";
import { QUARTER, clockText, spotText, downText, newSeries, situationOf, runoff, callTimeout, applyPlay as simApplyPlay, MAX_FG_DIST, fieldGoal as simFieldGoal, kickFieldGoal, punt } from "../../qb/js/sim/series.js";

// The daily game: four drives against the same coordinator, the same for
// everyone who picked the same playbook that day. Down, distance, field
// position, the clock and the kicks are the engine's (qb/js/sim/series.js).

export function fieldGoal(series) {
  const fg = simFieldGoal(series);
  return { ...fg, inRange: fg.dist <= MAX_FG_DIST };
}

export function applyPlay(series, result, info = {}) {
  const entry = simApplyPlay(series, result, info);
  if (entry) {
    entry.over = series.over ? { ...series.over } : null;
    entry.after = { down: series.down, togo: series.togo, los: series.los, clock: series.clock, quarter: series.quarter, running: series.running };
  }
  return entry;
}

export { QUARTER, clockText, spotText, downText, situationOf, runoff, callTimeout, MAX_FG_DIST, kickFieldGoal, punt };

// A drive is a series with the scenario's own words on it.
export function newDrive(sc) {
  return { ...newSeries(sc), name: sc.name, goal: sc.goal, section: sc.section || null };
}

// ---------------------------------------------------------------- the daily game

export function todayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

const hash = (rng) => rng.pick([HASH_LEFT, CENTER_X, HASH_RIGHT]);

export function createGame(dateKey, bookId) {
  const seedKey = `hc1:${dateKey}:${bookId}`;
  const rng = createRng(seedKey);
  // What the other team scores between your drives.
  const theirs = [rng.pick([0, 3, 7]), rng.pick([3, 7, 7]), rng.pick([0, 3, 7])];
  return { dateKey, bookId, seedKey, dice: rng, theirs, us: 0, them: 0, index: 0, drives: [], total: 4, over: false, result: null, plan: { d2: rng.int(98, 118), d2los: rng.int(22, 32), d3: rng.int(480, 660), d3los: rng.pick([8, 20, 25, 25, 32]), d4: rng.int(150, 250), d4los: rng.int(20, 30), d4lead: rng.int(225, 255), hashes: [hash(rng), hash(rng), hash(rng), hash(rng)] } };
}

// The next drive's situation, from the score so far.
export function nextScenario(game) {
  const i = game.index;
  const p = game.plan;
  const base = { us: game.us, them: game.them, ballX: p.hashes[i] };
  if (i === 0) return { ...base, name: "Opening drive", goal: "First quarter, no score. Start with your openers and see how they match your personnel.", section: "openers", quarter: 1, clock: QUARTER, los: 25, timeouts: 3 };
  if (i === 1) return { ...base, name: "Two-minute drill", goal: "Just under two minutes to the half. Points here are a bonus; the clock is the opponent.", quarter: 2, clock: p.d2, los: p.d2los, timeouts: 2 };
  if (i === 2) return { ...base, name: "Third quarter", goal: p.d3los <= 10 ? "Backed up near your own goal line. Get room first." : "Second half. He has a book on you by now: break a tendency.", quarter: 3, clock: p.d3, los: p.d3los, timeouts: 3 };
  const margin = game.us - game.them;
  if (margin > 0) return { ...base, name: "Four-minute drill", goal: `Up ${margin} with the ball. Run the clock out, or score to put it away.`, quarter: 4, clock: p.d4lead, los: p.d4los, timeouts: 2 };
  const need = margin === 0 ? "A field goal wins it." : margin >= -3 ? "A field goal ties it; a touchdown wins it." : margin >= -8 ? "You need a touchdown." : "You need a touchdown, and then some.";
  return { ...base, name: "Final drive", goal: `${margin === 0 ? "Tied" : `Down ${-margin}`} late in the fourth. ${need}`, quarter: 4, clock: p.d4, los: p.d4los, timeouts: 2 };
}

// Close out a drive: bank the points, let the other team answer.
export function finishDrive(game, drive) {
  game.us = drive.us;
  game.them = drive.them;
  game.drives.push({ name: drive.name, over: drive.over, plays: drive.plays, points: drive.points, startLos: drive.startLos, endLos: drive.los, time: drive.startClock - drive.clock });
  const i = game.index;
  game.index += 1;
  if (i < 3) {
    game.them += game.theirs[i];
    return { theirs: game.theirs[i] };
  }
  // After the last drive: a lead with time left still has to hold up.
  let answer = 0;
  const margin = game.us - game.them;
  const left = drive.clock;
  if (margin > 0 && left > 20 && drive.over.kind !== "clock") {
    const p = clamp(left / 170, 0, 0.75) * (margin <= 3 ? 1 : margin <= 8 ? 0.5 : 0.12);
    if (game.dice.chance(p)) answer = margin <= 3 ? (game.dice.chance(0.5) ? 7 : 3) : 7 + (margin > 7 ? 1 : 0);
    game.them += answer;
  }
  game.over = true;
  const m = game.us - game.them;
  game.result = m > 0 ? "win" : m < 0 ? "loss" : "tie";
  return { theirs: answer, final: true };
}
