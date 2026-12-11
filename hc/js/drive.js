import { createRng } from "../../qb/js/sim/rng.js";
import { HASH_LEFT, HASH_RIGHT, CENTER_X, GOAL_OPP } from "../../qb/js/sim/field.js";
import { clamp } from "../../qb/js/sim/geom.js";
import { TEMPOS } from "./call.js";
import { gainOf } from "./snap.js";

// Down, distance, field position and the clock, for one drive at a time, and
// the daily game: four drives against the same coordinator, the same for
// everyone who picked the same playbook that day.

export const QUARTER = 900;

export function clockText(sec) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function spotText(los) {
  const y = Math.round(los);
  if (y === 50) return "50";
  return y < 50 ? `OWN ${Math.max(1, y)}` : `OPP ${Math.max(1, 100 - y)}`;
}

export function downText(drive) {
  const d = ["", "1st", "2nd", "3rd", "4th"][drive.down];
  const goal = drive.los + drive.togo >= GOAL_OPP;
  return `${d} & ${goal ? "Goal" : Math.max(1, Math.round(drive.togo))}`;
}

export function newDrive(sc) {
  return {
    name: sc.name,
    goal: sc.goal,
    section: sc.section || null,
    quarter: sc.quarter,
    clock: sc.clock,
    los: sc.los,
    ballX: sc.ballX ?? CENTER_X,
    down: 1,
    togo: Math.min(10, GOAL_OPP - sc.los),
    timeouts: sc.timeouts,
    us: sc.us || 0,
    them: sc.them || 0,
    running: false,
    twoMinute: sc.clock <= 120 || sc.quarter === 1 || sc.quarter === 3,
    plays: [],
    over: null,
    points: 0,
    startClock: sc.clock,
    startLos: sc.los,
  };
}

export function situationOf(drive) {
  return { down: drive.down, togo: drive.togo, los: drive.los, ballX: drive.ballX, quarter: drive.quarter, clock: drive.clock, margin: drive.us - drive.them, timeouts: drive.timeouts };
}

function endDrive(drive, kind, points = 0, note = "") {
  drive.over = { kind, points, note };
  drive.points = points;
  drive.us += Math.max(0, points);
  if (points < 0) drive.them -= points;
  drive.running = false;
}

function tick(drive, seconds) {
  const before = drive.clock;
  drive.clock = before - seconds;
  // The first and third quarters just roll over into the next.
  if (drive.clock <= 0 && (drive.quarter === 1 || drive.quarter === 3)) {
    drive.quarter += 1;
    drive.clock += QUARTER;
    drive.twoMinute = false;
    return "quarter";
  }
  drive.clock = Math.max(0, drive.clock);
  // The two-minute warning stops it once in the second and fourth quarters.
  if (!drive.twoMinute && before > 120 && drive.clock <= 120) {
    drive.clock = 120;
    drive.twoMinute = true;
    drive.running = false;
    return "twoMinute";
  }
  return null;
}

// Before the snap: the clock runs while the offense huddles, by tempo.
// Returns what happened to the clock ("twoMinute", "expired" or null).
export function runoff(drive, tempo) {
  if (!drive.running) return null;
  const ev = tick(drive, (TEMPOS[tempo] || TEMPOS.normal).runoff);
  if (drive.clock <= 0) {
    endDrive(drive, "clock", 0, drive.quarter === 2 ? "The half ran out." : "Time ran out.");
    return "expired";
  }
  return ev;
}

export function callTimeout(drive) {
  if (drive.timeouts <= 0 || !drive.running) return false;
  drive.timeouts -= 1;
  drive.running = false;
  return true;
}

// Apply a finished play. Returns the entry added to drive.plays.
export function applyPlay(drive, result, info = {}) {
  const before = { down: drive.down, togo: drive.togo, los: drive.los, clock: drive.clock };
  const duration = Math.round((result.t || 4) + 2);
  const ev = tick(drive, duration);
  const gained = Math.round(gainOf(result));
  const entry = { ...info, before, result, gained, firstDown: false, td: false, turnover: false, clockEvent: ev };
  drive.plays.push(entry);
  const moving = result.kind === "complete" || result.kind === "run" || result.kind === "scramble" || result.kind === "sack";
  drive.running = ev !== "twoMinute" && moving && !result.oob;
  if (result.kind === "int" || result.turnover) {
    entry.turnover = true;
    endDrive(drive, result.kind === "int" ? "int" : "fumble", result.pick6 ? -7 : 0, result.kind === "int" ? "Intercepted." : "Fumble lost.");
    return entry;
  }
  drive.los = drive.los + gained;
  if (result.td || drive.los >= GOAL_OPP) {
    entry.td = true;
    drive.los = GOAL_OPP;
    endDrive(drive, "td", 7, "Touchdown, and the extra point is good.");
    return entry;
  }
  if (drive.los <= 0) {
    endDrive(drive, "safety", -2, "Safety.");
    return entry;
  }
  if (gained >= drive.togo) {
    entry.firstDown = true;
    drive.down = 1;
    drive.togo = Math.min(10, GOAL_OPP - drive.los);
  } else {
    drive.togo -= gained;
    drive.down += 1;
    if (drive.down > 4) {
      endDrive(drive, "downs", 0, "Turned it over on downs.");
      return entry;
    }
  }
  // The ball is spotted where the play ended, between the hashes.
  if (info.endX !== undefined) drive.ballX = clamp(info.endX, HASH_LEFT, HASH_RIGHT);
  if (drive.clock <= 0) endDrive(drive, "clock", 0, drive.quarter === 2 ? "The half ran out." : "Time ran out.");
  return entry;
}

// Field goals: the kick is the line of scrimmage plus 17.
export function fieldGoal(drive) {
  const dist = Math.round(GOAL_OPP - drive.los + 17);
  const p = dist <= 32 ? 0.98 : dist <= 37 ? 0.95 : dist <= 42 ? 0.9 : dist <= 47 ? 0.83 : dist <= 51 ? 0.74 : dist <= 55 ? 0.6 : dist <= 59 ? 0.4 : dist <= 63 ? 0.2 : 0.04;
  return { dist, p };
}

export function kickFieldGoal(drive, rng) {
  const { dist, p } = fieldGoal(drive);
  tick(drive, 5);
  const good = rng.chance(p);
  endDrive(drive, good ? "fg" : "fgMiss", good ? 3 : 0, good ? `The ${dist}-yard field goal is good.` : `The ${dist}-yard field goal is no good.`);
  return good;
}

export function punt(drive, rng) {
  const net = Math.round(clamp(rng.gauss(42, 5), 28, GOAL_OPP - drive.los - 1));
  tick(drive, 8);
  endDrive(drive, "punt", 0, `Punted ${net} yards.`);
  return net;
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
  return { dateKey, bookId, seedKey, rng, theirs, us: 0, them: 0, index: 0, drives: [], total: 4, over: false, result: null, plan: { d2: rng.int(98, 118), d2los: rng.int(22, 32), d3: rng.int(480, 660), d3los: rng.pick([8, 20, 25, 25, 32]), d4: rng.int(150, 250), d4los: rng.int(20, 30), d4lead: rng.int(225, 255), hashes: [hash(rng), hash(rng), hash(rng), hash(rng)] } };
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
    if (game.rng.chance(p)) answer = margin <= 3 ? (game.rng.chance(0.5) ? 7 : 3) : 7 + (margin > 7 ? 1 : 0);
    game.them += answer;
  }
  game.over = true;
  const m = game.us - game.them;
  game.result = m > 0 ? "win" : m < 0 ? "loss" : "tie";
  return { theirs: answer, final: true };
}
