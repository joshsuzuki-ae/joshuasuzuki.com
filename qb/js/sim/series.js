import { HASH_LEFT, HASH_RIGHT, CENTER_X, GOAL_OPP, downLabel } from "./field.js";
import { clamp } from "./geom.js";

// A series: down and distance, field position, the clock and the score, for
// one possession. The rules of the game between snaps: what a play does to
// the down and the clock, when the clock runs, the two-minute warning,
// timeouts, how a possession ends, and what a kick is worth.
//
// A game that plays more than one snap in a row keeps one of these and feeds
// it each snap's result (`applyPlay`). The engine's snaps don't need one, so
// a game of single snaps is untouched.

export const QUARTER = 900; // seconds

// What a tempo costs: where on the play clock the ball is snapped, and how
// much game clock runs off between plays when the clock is running.
export const TEMPO_CLOCK = {
  normal: { snapAt: 12, runoff: 30 }, // huddle
  hurry: { snapAt: 26, runoff: 13 }, // no huddle
  milk: { snapAt: 2, runoff: 39 }, // let the play clock run down
};

export function clockText(sec) {
  const s = Math.max(0, Math.round(sec));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

// The spot the way a scoreboard has it.
export function spotText(los) {
  const y = Math.round(los);
  if (y === 50) return "50";
  return y < 50 ? `OWN ${Math.max(1, y)}` : `OPP ${Math.max(1, 100 - y)}`;
}

export function downText(series) {
  const goal = series.los + series.togo >= GOAL_OPP;
  return `${downLabel(series.down)} & ${goal ? "Goal" : Math.max(1, Math.round(series.togo))}`;
}

// What a play gained for the down and distance: a catch, a run, a scramble
// or a sack (which loses).
export function gainOf(result) {
  return result.kind === "complete" || result.kind === "run" || result.kind === "scramble" || result.kind === "sack" ? result.yards : 0;
}

// First and ten (or goal) at `los`. start: { quarter, clock (seconds left in
// the quarter), los, ballX, timeouts, us, them }.
export function newSeries(start) {
  return {
    quarter: start.quarter,
    clock: start.clock,
    los: start.los,
    ballX: start.ballX ?? CENTER_X,
    down: 1,
    togo: Math.min(10, GOAL_OPP - start.los),
    timeouts: start.timeouts ?? 3,
    us: start.us || 0,
    them: start.them || 0,
    // The clock starts stopped (a change of possession).
    running: false,
    // The warning has been given, or this quarter has none.
    twoMinute: start.clock <= 120 || start.quarter === 1 || start.quarter === 3,
    plays: [],
    over: null,
    points: 0,
    startClock: start.clock,
    startLos: start.los,
  };
}

// The situation a snap is played in.
export function situationOf(series) {
  return { down: series.down, togo: series.togo, los: series.los, ballX: series.ballX, quarter: series.quarter, clock: series.clock, margin: series.us - series.them, timeouts: series.timeouts };
}

// The possession is over. `points` are the offense's (a negative number is
// the other team's: a safety, a pick-six).
function endSeries(series, kind, points = 0, note = "") {
  series.over = { kind, points, note };
  series.points = points;
  series.us += Math.max(0, points);
  if (points < 0) series.them -= points;
  series.running = false;
}

function tick(series, seconds) {
  const before = series.clock;
  series.clock = before - seconds;
  // The first and third quarters roll over into the next.
  if (series.clock <= 0 && (series.quarter === 1 || series.quarter === 3)) {
    series.quarter += 1;
    series.clock += QUARTER;
    series.twoMinute = false;
    return "quarter";
  }
  series.clock = Math.max(0, series.clock);
  // The two-minute warning stops it once in the second and fourth quarters.
  if (!series.twoMinute && before > 120 && series.clock <= 120) {
    series.clock = 120;
    series.twoMinute = true;
    series.running = false;
    return "twoMinute";
  }
  return null;
}

function expired(series) {
  endSeries(series, "clock", 0, series.quarter === 2 ? "The half ran out." : "Time ran out.");
}

// Before the snap: the clock runs while the offense gets to the line, if it
// is running. `tempo` is a TEMPO_CLOCK key or a number of seconds. Returns
// what happened to the clock: "twoMinute", "quarter", "expired" or null.
export function runoff(series, tempo = "normal") {
  if (!series.running) return null;
  const seconds = typeof tempo === "number" ? tempo : (TEMPO_CLOCK[tempo] || TEMPO_CLOCK.normal).runoff;
  const ev = tick(series, seconds);
  if (series.clock <= 0) {
    expired(series);
    return "expired";
  }
  return ev;
}

// A timeout stops a running clock. False when there is none left or the
// clock is already stopped.
export function callTimeout(series) {
  if (series.timeouts <= 0 || !series.running) return false;
  series.timeouts -= 1;
  series.running = false;
  return true;
}

// Does going out of bounds stop the clock now? Only in the last two minutes
// of the first half and the last five minutes of the game.
export function outOfBoundsStops(series) {
  return (series.quarter === 2 && series.clock <= 120) || (series.quarter === 4 && series.clock <= 300);
}

// Apply a finished snap's result ({ kind, yards, td, turnover, pick6, oob,
// t: seconds the play took }). `info` is kept on the entry; info.endX spots
// the ball between the hashes. Returns the entry added to series.plays.
export function applyPlay(series, result, info = {}) {
  const before = { down: series.down, togo: series.togo, los: series.los, clock: series.clock };
  const ev = tick(series, Math.round((result.t || 4) + 2));
  const gained = Math.round(gainOf(result));
  const entry = { ...info, before, result, gained, firstDown: false, td: false, turnover: false, clockEvent: ev };
  series.plays.push(entry);
  // The clock keeps running after a catch, a run, a scramble or a sack. An
  // incompletion stops it. Going out of bounds stops it only late: in the
  // last two minutes of the first half and the last five of the game.
  // Before that it restarts when the ball is spotted.
  const moving = result.kind === "complete" || result.kind === "run" || result.kind === "scramble" || result.kind === "sack";
  series.running = ev !== "twoMinute" && moving && !(result.oob && outOfBoundsStops(series));
  if (result.kind === "int" || result.turnover) {
    entry.turnover = true;
    endSeries(series, result.kind === "int" ? "int" : "fumble", result.pick6 ? -7 : 0, result.kind === "int" ? "Intercepted." : "Fumble lost.");
    return entry;
  }
  series.los += gained;
  if (result.td || series.los >= GOAL_OPP) {
    entry.td = true;
    series.los = GOAL_OPP;
    endSeries(series, "td", 7, "Touchdown, and the extra point is good.");
    return entry;
  }
  if (series.los <= 0) {
    endSeries(series, "safety", -2, "Safety.");
    return entry;
  }
  if (gained >= series.togo) {
    entry.firstDown = true;
    series.down = 1;
    series.togo = Math.min(10, GOAL_OPP - series.los);
  } else {
    series.togo -= gained;
    series.down += 1;
    if (series.down > 4) {
      endSeries(series, "downs", 0, "Turned it over on downs.");
      return entry;
    }
  }
  if (info.endX !== undefined) series.ballX = clamp(info.endX, HASH_LEFT, HASH_RIGHT);
  if (series.clock <= 0) expired(series);
  return entry;
}

// A field goal from here: the kick is the line of scrimmage plus 17 yards,
// and how often it is good from that far.
export function fieldGoal(series) {
  const dist = Math.round(GOAL_OPP - series.los + 17);
  const p = dist <= 32 ? 0.98 : dist <= 37 ? 0.95 : dist <= 42 ? 0.9 : dist <= 47 ? 0.83 : dist <= 51 ? 0.74 : dist <= 55 ? 0.72 : dist <= 59 ? 0.6 : dist <= 63 ? 0.4 : 0.08;
  return { dist, p };
}

export function kickFieldGoal(series, rng) {
  const { dist, p } = fieldGoal(series);
  tick(series, 5);
  const good = rng.chance(p);
  endSeries(series, good ? "fg" : "fgMiss", good ? 3 : 0, good ? `The ${dist}-yard field goal is good.` : `The ${dist}-yard field goal is no good.`);
  return good;
}

// A punt: about 42 net. One that would reach the end zone is a touchback,
// out to the 20, unless the coverage downs it inside the 10. Returns the
// net yards; series.over.touchback says when it was one.
const PUNT_PINNED = 0.5; // how often a punt headed for the end zone is downed inside the 10
export function punt(series, rng) {
  let net = Math.round(clamp(rng.gauss(42, 5), 28, 70));
  let touchback = false;
  if (series.los + net >= GOAL_OPP) {
    const spot = GOAL_OPP - rng.int(2, 9);
    if (rng.chance(PUNT_PINNED) && spot > series.los) net = spot - series.los;
    else {
      touchback = true;
      net = GOAL_OPP - 20 - series.los;
    }
  }
  tick(series, 8);
  endSeries(series, "punt", 0, touchback ? "Punted into the end zone: a touchback." : `Punted ${net} yards.`);
  series.over.touchback = touchback;
  return net;
}
