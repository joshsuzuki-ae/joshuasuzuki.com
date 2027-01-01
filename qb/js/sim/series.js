import { HASH_LEFT, HASH_RIGHT, CENTER_X, GOAL_OPP, downLabel, hashX } from "./field.js";
import { clamp } from "./geom.js";

// A series: down and distance, field position, game clock, play clock, score,
// and timeouts for both sides across one possession. Follows the 2026 NFL
// Playing Rules (Rule 4 Game Timing, Rule 7-2-1 kneel, Rule 8-2-1 spike).
//
// A game that plays continuous snaps keeps a series (or a multi-possession
// situation from situations.js) and feeds it each snap's result (`applyPlay`).
// Single-snap games (the Daily Five) do not instantiate a series and are
// untouched.

export const QUARTER = 900; // seconds per quarter (Rule 4-1-1)

// Play clock intervals in seconds (Rule 4-6-1, 4-6-2, 4-6-3).
export const PLAY_CLOCK = {
  normal: 40, // standard interval after a play ends
  admin: 25, // timeout, two-minute warning, quarter end, change of possession, penalty
  runoff: 30, // after a 10-second runoff (Rule 4-6-3-c, 4-7-1 Item 1)
  minReset: 10, // floor on stoppage reset (Rule 4-6-3-d)
};

// What a tempo costs for discrete between-play runoff (HC1 and QB1 huddle
// transitions): where on the play clock the ball is snapped, and how much
// game clock runs off between plays when the clock is running.
export const TEMPO_CLOCK = {
  normal: { snapAt: 12, runoff: 30 }, // huddle
  hurry: { snapAt: 26, runoff: 13 }, // no huddle
  milk: { snapAt: 2, runoff: 39 }, // let the play clock run down
};

export const SPIKE_SET_TIME = 12; // hurry-to-line seconds for discrete callers (e.g. HC1)
export const KICK_SET_TIME = TEMPO_CLOCK.hurry.runoff; // seconds to get FG/punt unit set on a running clock

// Live play durations (seconds) shared by applyPlay, spike, kneel, kicks, and clock grading.
export const PLAY_TIME = {
  pass: 5,
  spike: 2,
  kneel: 2,
  fg: 5,
  punt: 8,
  sack: 6,
};

// Reliable field-goal range (59-yard kick, 60% make rate in fieldGoal()).
export const FG_RANGE_LOS = 58;
// Maximum offered field-goal attempt distance in yards (own 49 = 68-yard kick),
// shared by QB1, First Person, and HC1 via canFieldGoal() / availableClockActions().
export const MAX_FG_DIST = 68;
// Typical chunk gain per remaining play when testing if plays still needed fit the clock.
export const HURRY_CHUNK_YARDS = 25;

// Seconds added to a simulated play's length. Plays on the earlier clock run
// short. Plays on the measured one (s.physics 2) last about as long as real
// ones, and half a second keeps what they cost where it was.
export const PLAY_PAD = { earlier: 2, measured: 0.5 };

// The padding for a play on `snap`. A handoff's simulated time ends at the
// mesh, so it keeps the earlier padding.
export function playPad(snap) {
  return snap && snap.physics === 2 && !snap.run && !(snap.drop && snap.drop.run) ? PLAY_PAD.measured : PLAY_PAD.earlier;
}

// Live play duration from simulation elapsed seconds `t`. `snap` is the
// simulated snap it was played on, where there is one.
export function playDuration(t, snap = null) {
  return Math.max(2, Math.round((t || 4) + playPad(snap)));
}

export function clockText(sec) {
  const clamped = Math.max(0, sec);
  const s = clamped <= 1e-6 ? 0 : Math.max(1, Math.ceil(clamped - 1e-9));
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

// What a play gained for the down and distance: a catch, a run, a scramble,
// a sack, or a kneel (which loses).
export function gainOf(result) {
  if (!result) return 0;
  return result.kind === "complete" || result.kind === "run" || result.kind === "scramble" || result.kind === "sack" || result.kind === "kneel" ? result.yards : 0;
}

function setPlayClock(series, sec) {
  series.playClockMax = sec;
  series.playClock = sec;
}

function clockIsRunning(series) {
  return (series.running || series.clockStart === "ready") && !series.untimedDown;
}

// Start a series at `los` (defaults to 1st & 10 at OWN 25, Q1 15:00).
export function newSeries(start = {}) {
  const quarter = clamp(start.quarter ?? 1, 1, 4);
  const clock = clamp(start.clock ?? QUARTER, 0, QUARTER);
  const los = clamp(start.los ?? 25, 1, GOAL_OPP - 1);
  const down = clamp(start.down ?? 1, 1, 4);
  const maxTogo = GOAL_OPP - los;
  const togo = clamp(start.togo ?? Math.min(10, maxTogo), 1, maxTogo);
  const ballX = typeof start.ballX === "string" ? hashX(start.ballX) : clamp(start.ballX ?? CENTER_X, HASH_LEFT, HASH_RIGHT);
  const running = !!start.running;
  const clockStart = start.clockStart ?? (running ? "running" : "snap");
  const playClockMax = start.playClock ?? (running ? PLAY_CLOCK.normal : PLAY_CLOCK.admin);
  // The two-minute warning applies once in Q2 and once in Q4. If a situation
  // starts at or under 2:00 (or in Q1/Q3), it has already occurred or does not apply.
  const twoMinute = start.twoMinute !== undefined ? !!start.twoMinute : clock <= 120 || quarter === 1 || quarter === 3;
  const us = start.us || 0;
  const them = start.them || 0;
  return {
    quarter,
    clock,
    los,
    ballX,
    down,
    togo,
    timeouts: clamp(start.timeouts ?? 3, 0, 3),
    oppTimeouts: clamp(start.oppTimeouts ?? 3, 0, 3),
    us,
    them,
    running,
    clockStart,
    playClock: playClockMax,
    playClockMax,
    twoMinute,
    tryChoice: !!start.tryChoice,
    pendingTry: null,
    untimedDown: false,
    deadBallTimeout: { off: false, def: false },
    consecutiveDelays: 0,
    plays: [],
    over: null,
    points: 0,
    startQuarter: quarter,
    startClock: clock,
    startLos: los,
    startUs: us,
    startThem: them,
  };
}

// The live situation snapshot handed to snap builders and defensive AI.
export function situationOf(series) {
  return {
    down: series.down,
    togo: series.togo,
    los: series.los,
    ballX: series.ballX,
    quarter: series.quarter,
    clock: series.clock,
    margin: series.us - series.them,
    timeouts: series.timeouts,
    oppTimeouts: series.oppTimeouts,
    playClock: series.playClock,
    running: series.running,
  };
}

// End the possession. `points` are the offense's (negative for opponent scores:
// safety, pick-six).
function endSeries(series, kind, points = 0, note = "", extra = {}) {
  series.over = { kind, points, note, ...extra };
  series.points = points;
  series.us += Math.max(0, points);
  if (points < 0) series.them -= points;
  series.running = false;
  series.clockStart = "snap";
  setPlayClock(series, PLAY_CLOCK.admin);
}

// Advance the game clock by `seconds`. When `live` is true (during a snapped
// play), a play that crosses 2:00 finishes at its actual clock before the
// two-minute warning stops it (Rule 4-4-h). When `live` is false (between
// plays), the clock stops at exactly 2:00. Q1 and Q3 roll over to Q2/Q4 at
// 15:00 with clock stopped and a 25-second play clock (Rule 4-2-3, 4-6-2-d).
function advanceClock(series, seconds, { live = false } = {}) {
  if (seconds <= 0) return null;
  const before = series.clock;
  const after = before - seconds;
  if (after <= 0 && (series.quarter === 1 || series.quarter === 3)) {
    series.quarter += 1;
    series.clock = QUARTER;
    series.twoMinute = false;
    series.running = false;
    series.clockStart = "snap";
    setPlayClock(series, PLAY_CLOCK.admin);
    return "quarter";
  }
  if (!series.twoMinute && (series.quarter === 2 || series.quarter === 4) && before > 120 && after <= 120) {
    series.clock = live ? Math.max(0, after) : 120;
    series.twoMinute = true;
    series.running = false;
    series.clockStart = "snap";
    setPlayClock(series, PLAY_CLOCK.admin);
    return "twoMinute";
  }
  series.clock = Math.max(0, after);
  return null;
}

function expired(series) {
  endSeries(series, "clock", 0, series.quarter === 2 ? "The half ran out." : "Time ran out.");
}

// Real-time pre-snap clock tick (dt in seconds, for live play clocks at the
// line in QB1 and First Person). Advances playClock and (when running or
// starting on ready-for-play) the game clock, firing whichever event occurs
// first: two-minute warning, quarter rollover, half/game expiry, or play-clock
// delay of game ("delay").
export function tickClock(series, dt) {
  if (series.over || series.pendingTry || dt <= 0) return null;
  const gameRuns = clockIsRunning(series);
  if (gameRuns) series.running = true;

  let gameEventIn = Infinity;
  if (gameRuns) {
    if (!series.twoMinute && (series.quarter === 2 || series.quarter === 4) && series.clock > 120) {
      gameEventIn = series.clock - 120;
    } else {
      gameEventIn = series.clock;
    }
  }
  const delayIn = series.playClock > 0 ? series.playClock : 0;

  if (gameEventIn <= dt && gameEventIn <= delayIn) {
    series.playClock = Math.max(0, series.playClock - gameEventIn);
    const ev = advanceClock(series, gameEventIn, { live: false });
    if (ev === "twoMinute" || ev === "quarter") return ev;
    if (series.clock <= 0 && (series.quarter === 2 || series.quarter === 4)) {
      expired(series);
      return "expired";
    }
    return null;
  }

  if (delayIn <= dt) {
    if (gameRuns && delayIn > 0) series.clock = Math.max(0, series.clock - delayIn);
    series.playClock = 0;
    return "delay";
  }

  series.playClock = Math.max(0, series.playClock - dt);
  if (gameRuns) series.clock = Math.max(0, series.clock - dt);
  return null;
}

// Discrete between-play clock advance (`tempo` is a TEMPO_CLOCK key or a number
// of seconds). Only ticks the game clock when running or restarting on ready.
// Returns "twoMinute", "quarter", "expired", or null.
export function runoff(series, tempo = "normal") {
  if (series.over || series.pendingTry || !clockIsRunning(series)) return null;
  series.running = true;
  const named = typeof tempo === "string" ? TEMPO_CLOCK[tempo] || TEMPO_CLOCK.normal : null;
  const seconds = typeof tempo === "number" ? tempo : named.runoff;
  if (seconds <= 0) return null;
  const ev = advanceClock(series, seconds, { live: false });
  if (ev === "twoMinute" || ev === "quarter") return ev;
  if (series.clock <= 0 && (series.quarter === 2 || series.quarter === 4)) {
    expired(series);
    return "expired";
  }
  if (named) series.playClock = Math.min(series.playClock, named.snapAt);
  else series.playClock = Math.max(0, series.playClock - seconds);
  return null;
}

// Charged team timeout (Rule 4-5-1). `side`: "off" (default) or "def".
// Allowed on a running or stopped clock (e.g. to save the play clock or change
// call), except at most one per team per dead-ball period (Rule 4-5-1 Item 3).
export function callTimeout(series, side = "off") {
  const who = side === "def" ? "def" : "off";
  if (series.over || series.pendingTry || series.deadBallTimeout[who]) return false;
  if (who === "off") {
    if (series.timeouts <= 0) return false;
    series.timeouts -= 1;
  } else {
    if (series.oppTimeouts <= 0) return false;
    series.oppTimeouts -= 1;
  }
  series.deadBallTimeout[who] = true;
  series.running = false;
  series.clockStart = "snap";
  setPlayClock(series, PLAY_CLOCK.admin);
  return true;
}

// Out-of-bounds clock rule (Rule 4-3-2-a): stops the clock until the next snap
// only in the last two minutes of the first half and the last five minutes of
// the second half. Outside those windows, the clock restarts on ready-for-play.
export function outOfBoundsStops(series) {
  return (series.quarter === 2 && series.clock <= 120) || (series.quarter === 4 && series.clock <= 300);
}

// True when the offense needs sideline routes to hold the paint and get out of
// bounds to stop the clock (hurry-up inside the NFL OOB clock-stop windows).
export function needsClockStop(series, goal = null) {
  if (!series || series.over) return false;
  return clockRegime(series, goal).mode === "hurry" && outOfBoundsStops(series);
}

// Does an untimed Try at Q4 0:00 affect the outcome (Rule 4-8-2-c)?
function tryMattersAtZero(series) {
  if (series.quarter !== 4 || series.clock > 0) return true;
  const deficit = series.them - series.us;
  // Ahead already or down by 3+: +1 or +2 cannot change win/tie/loss.
  return deficit >= 0 && deficit <= 2;
}

// Apply a finished snap's result ({ kind, yards, td, turnover, pick6, oob,
// t: seconds the play took, spotY?, touchback? }). `info` is kept on the entry;
// info.endX spots the ball between the hashes; info.playTime overrides elapsed
// play seconds. Returns the entry added to series.plays.
export function applyPlay(series, result, info = {}) {
  if (series.over || series.pendingTry) return null;
  const before = { down: series.down, togo: series.togo, los: series.los, clock: series.clock, quarter: series.quarter };
  const playTime = info.playTime !== undefined ? info.playTime : playDuration(result.t);
  let ev = null;
  if (series.untimedDown) {
    series.untimedDown = false;
  } else {
    ev = advanceClock(series, playTime, { live: true });
  }
  series.deadBallTimeout = { off: false, def: false };
  series.consecutiveDelays = 0;

  if (result.kind === "penalty") return enforcePenalty(series, result, info, before, ev);

  const gained = Math.round(gainOf(result));
  const entry = { ...info, before, result, gained, firstDown: false, td: false, turnover: false, clockEvent: ev };
  series.plays.push(entry);

  // Clock status after the down (Rule 4-3-2, 4-4).
  const moving = result.kind === "complete" || result.kind === "run" || result.kind === "scramble" || result.kind === "sack" || result.kind === "kneel";
  const oobStop = !!(result.oob && outOfBoundsStops(series));
  const oobReady = !!(result.oob && !oobStop);
  if (ev === "twoMinute" || ev === "quarter") {
    series.running = false;
    series.clockStart = "snap";
    setPlayClock(series, PLAY_CLOCK.admin);
  } else if (moving && !oobStop) {
    series.running = true;
    series.clockStart = oobReady ? "ready" : "running";
    setPlayClock(series, PLAY_CLOCK.normal);
  } else {
    series.running = false;
    series.clockStart = "snap";
    setPlayClock(series, PLAY_CLOCK.normal);
  }

  if (result.kind === "int" || result.turnover) {
    entry.turnover = true;
    let oppSpot;
    if (result.pick6) oppSpot = 35;
    else if (result.kind === "int") {
      if (result.touchback) oppSpot = 20;
      else if (result.spotY !== undefined) oppSpot = clamp(GOAL_OPP - Math.round(result.spotY), 1, GOAL_OPP - 1);
      else oppSpot = clamp(GOAL_OPP - clamp(series.los + 12, 1, 80), 20, GOAL_OPP - 1);
    } else {
      oppSpot = clamp(GOAL_OPP - clamp(series.los + gained, 1, GOAL_OPP - 1), 1, GOAL_OPP - 1);
    }
    endSeries(series, result.kind === "int" ? "int" : "fumble", result.pick6 ? -7 : 0, result.kind === "int" ? "Intercepted." : "Fumble lost.", { oppSpot });
    return entry;
  }

  series.los += gained;
  if (result.td || series.los >= GOAL_OPP) {
    entry.td = true;
    series.los = GOAL_OPP;
    if (series.tryChoice) {
      series.points = 6;
      series.us += 6;
      series.running = false;
      series.clockStart = "snap";
      setPlayClock(series, PLAY_CLOCK.admin);
      if (!tryMattersAtZero(series)) {
        series.over = { kind: "td", points: 6, tryKind: "none", tryGood: null, oppSpot: 35, note: "Touchdown as time expires!" };
      } else {
        series.pendingTry = { atClock: series.clock, untimed: series.clock === 0 };
      }
    } else {
      endSeries(series, "td", 7, "Touchdown, and the extra point is good.", { oppSpot: 35 });
    }
    return entry;
  }

  if (series.los <= 0) {
    series.los = 0;
    endSeries(series, "safety", -2, "Safety.", { oppSpot: 35 });
    return entry;
  }

  if (gained >= series.togo) {
    entry.firstDown = true;
    series.down = 1;
    series.togo = Math.min(10, GOAL_OPP - series.los);
  } else {
    series.togo -= gained;
    if (series.down >= 4) {
      // If time expired in Q2/Q4 during the 4th-down play, the half/game ends
      // on the clock rather than giving the opponent an untimed possession.
      if (series.clock <= 0 && (series.quarter === 2 || series.quarter === 4)) {
        expired(series);
      } else {
        endSeries(series, "downs", 0, "Turned it over on downs.", { oppSpot: clamp(GOAL_OPP - series.los, 1, GOAL_OPP - 1) });
      }
      return entry;
    }
    series.down += 1;
  }

  if (info.endX !== undefined) series.ballX = clamp(info.endX, HASH_LEFT, HASH_RIGHT);
  if (series.clock <= 0 && (series.quarter === 2 || series.quarter === 4)) expired(series);
  return entry;
}

// An accepted live-ball foul by the offense ({ kind: "penalty", yards: -10,
// calledBack: the play as it ran }). The play is wiped out, the yards come off
// the previous spot and the down is replayed. The time the play took stays
// used, and a foul by the offense never extends the half (Rule 4-8-2).
function enforcePenalty(series, result, info, before, ev) {
  const cost = Math.max(0, Math.round(Math.abs(result.yards || 0)));
  // Never into the end zone: half the distance at most.
  const yards = Math.min(cost, Math.max(0, Math.floor(series.los / 2)));
  // (info.endX is ignored: the ball goes back on the hash it was snapped from.)
  const entry = { ...info, before, result, gained: yards ? -yards : 0, firstDown: false, td: false, turnover: false, clockEvent: ev, penalty: true };
  series.plays.push(entry);
  series.los -= yards;
  series.togo += yards;
  const was = result.calledBack;
  const wouldRun = !was || ["complete", "run", "scramble", "sack"].includes(was.kind);
  // The clock stops for the foul and restarts on the ready signal, except in
  // the last two minutes of the half and five of the game (Rule 4-3-2-e),
  // the same windows as the out-of-bounds rule.
  const ready = wouldRun && !ev && !outOfBoundsStops(series);
  series.running = ready;
  series.clockStart = ready ? "ready" : "snap";
  setPlayClock(series, PLAY_CLOCK.admin);
  if (series.clock <= 0 && (series.quarter === 2 || series.quarter === 4)) expired(series);
  return entry;
}

// Resolve an untimed Try after a touchdown when `tryChoice` is enabled
// (Rule 4-3-2-h, 4-8-2-c, 11-3). `kind`: "pat" or "two". For "two", a live
// 2-yard snap result may be passed as `snapResult`; otherwise `rng` resolves it.
export function applyTry(series, kind, rng = null, snapResult = null) {
  if (!series.pendingTry) return null;
  const isTwo = kind === "two";
  let good;
  if (isTwo) {
    // (A foul by the offense on the try: the try fails.)
    if (snapResult && snapResult.kind === "penalty") good = false;
    else if (snapResult) good = !!(snapResult.td || (gainOf(snapResult) >= 2 && snapResult.kind !== "int" && !snapResult.turnover));
    else good = rng ? rng.chance(0.48) : false;
  } else {
    good = rng ? rng.chance(0.94) : true;
  }
  const pts = good ? (isTwo ? 2 : 1) : 0;
  series.pendingTry = null;
  series.points += pts;
  series.us += pts;
  const note = isTwo
    ? good
      ? "Touchdown, and the two-point conversion is good!"
      : snapResult && snapResult.kind === "penalty"
        ? "Touchdown, but the two-point try fails on a penalty."
        : "Touchdown, but the two-point try fails."
    : good
      ? "Touchdown, and the extra point is good."
      : "Touchdown, but the extra point is no good.";
  series.over = { kind: "td", points: series.points, tryKind: isTwo ? "two" : "pat", tryGood: good, oppSpot: 35, note };
  return { kind: isTwo ? "two" : "pat", good, points: pts, note };
}

// Legal spike (Rule 8-2-1 Item 3): stops a running clock at the cost of a down.
export function canSpike(series) {
  return !series.over && !series.pendingTry && series.clock > 0 && clockIsRunning(series);
}

export function spike(series, opts = {}) {
  if (!canSpike(series)) return null;
  if (opts.getSet > 0) {
    const pre = runoff(series, opts.getSet);
    if (pre === "expired") return { kind: "expired", beforeSnap: true, clockEvent: "expired" };
    if (pre === "twoMinute" || pre === "quarter") return { kind: pre, beforeSnap: true, clockEvent: pre };
  }
  return applyPlay(series, { kind: "incomplete", yards: 0, spike: true, t: 0 }, { ...(opts.info || {}), spike: true, playTime: opts.playTime ?? PLAY_TIME.spike });
}

// Quarterback kneel (Rule 7-2-1): -1 yard, keeps the clock running, costs a down.
export function canKneel(series) {
  return !series.over && !series.pendingTry && series.clock > 0;
}

export function kneel(series, opts = {}) {
  if (!canKneel(series)) return null;
  return applyPlay(series, { kind: "kneel", yards: -1, t: 0 }, { ...(opts.info || {}), kneel: true, playTime: opts.playTime ?? PLAY_TIME.kneel });
}

// True iff victory-formation kneels alone can exhaust the current half/game
// without turning the ball over on downs, accounting for down, opponent
// timeouts, play clock, and an unused two-minute warning.
export function canKneelOut(series) {
  if (!canKneel(series) || (series.quarter !== 2 && series.quarter !== 4)) return false;
  if (series.los <= 4) return false; // too close to own end zone to kneel safely
  let clock = series.clock;
  let running = clockIsRunning(series);
  let playClock = series.playClock;
  let oppTimeouts = series.oppTimeouts;
  let twoMinute = series.twoMinute;

  for (let d = series.down; d <= 4; d++) {
    // Pre-snap drain if clock is already running.
    if (running) {
      const bleed = Math.max(0, playClock - 2);
      if (!twoMinute && clock > 120 && clock - bleed <= 120) {
        clock = 120;
        twoMinute = true;
        running = false;
        playClock = PLAY_CLOCK.admin;
      } else {
        clock -= bleed;
        if (clock <= 0) return true;
      }
    }
    // Snap the kneel (PLAY_TIME.kneel play time).
    const beforeSnap = clock;
    clock -= PLAY_TIME.kneel;
    if (clock <= 0) return true;
    // If this was 4th down and time remains, it would be a turnover on downs.
    if (d === 4) return false;
    // Post-kneel stoppage check: two-minute warning or defense timeout.
    if (!twoMinute && beforeSnap > 120 && clock <= 120) {
      twoMinute = true;
      running = false;
      playClock = PLAY_CLOCK.admin;
    } else if (oppTimeouts > 0) {
      oppTimeouts -= 1;
      running = false;
      playClock = PLAY_CLOCK.admin;
    } else {
      running = true;
      playClock = PLAY_CLOCK.normal;
    }
  }
  return false;
}

// Delay of game / dead-ball offensive foul (Rule 4-6 & Rule 4-7-1).
// Enforces -5 yards (half distance if inside own 10; 2nd successive delay on
// the same down while time is in is -15 yards unsportsmanlike with clock on
// snap per Rule 12-3-1-n & 4-3-2-e-4). After the two-minute warning while time
// is in, enforces a 10-second runoff + 30-second play clock starting on ready
// (Rule 4-6-3-c, 4-3-2-g, 4-7-1 Item 1), unless offense burns a timeout
// (`opts.useTimeout`) or defense declines (`opts.declineRunoff`, which defaults
// to declining when the offense leads).
export function delayOfGame(series, opts = {}) {
  if (series.over || series.pendingTry) return null;
  const wasRunning = clockIsRunning(series);
  const successive = wasRunning && series.consecutiveDelays >= 1;
  const basePen = successive ? 15 : 5;
  const beforeLos = series.los;
  const rawPen = series.los < basePen * 2 ? Math.floor(series.los / 2) : basePen;
  series.los = Math.max(1, series.los - rawPen);
  const yards = beforeLos - series.los;
  series.togo += yards;
  series.consecutiveDelays = wasRunning ? series.consecutiveDelays + 1 : 0;
  series.deadBallTimeout = { off: false, def: false };

  const inTwoMin = (series.quarter === 2 || series.quarter === 4) && (series.twoMinute || series.clock <= 120);
  if (inTwoMin && wasRunning) {
    if (opts.useTimeout && series.timeouts > 0) {
      series.timeouts -= 1;
      series.deadBallTimeout.off = true;
      series.running = false;
      series.clockStart = "snap";
      setPlayClock(series, PLAY_CLOCK.admin);
      return { yards, successive, runoff: 0, timeoutUsed: true, declined: false, expired: false };
    }
    const declined = opts.declineRunoff !== undefined ? !!opts.declineRunoff : series.us > series.them;
    if (declined) {
      series.running = false;
      series.clockStart = "snap";
      setPlayClock(series, PLAY_CLOCK.admin);
      return { yards, successive, runoff: 0, timeoutUsed: false, declined: true, expired: false };
    }
    series.clock = Math.max(0, series.clock - 10);
    if (series.clock <= 0) {
      endSeries(series, "clock", 0, series.quarter === 2 ? "The half ended on a 10-second runoff." : "The game ended on a 10-second runoff.");
      return { yards, successive, runoff: 10, timeoutUsed: false, declined: false, expired: true };
    }
    // Rule 4-7-1 Item 1 starts on ready unless another rule prescribes otherwise;
    // Rule 4-3-2(e)(4) prescribes start on snap for two successive delays.
    series.running = !successive;
    series.clockStart = successive ? "snap" : "ready";
    setPlayClock(series, PLAY_CLOCK.runoff);
    return { yards, successive, runoff: 10, timeoutUsed: false, declined: false, expired: false };
  }

  // Rule 4-3-2(e): starts on snap in Q4/OT (offensive dead-ball foul), Q2 after
  // two-minute warning, successive delay, or if already stopped.
  const startOnSnap = !wasRunning || successive || series.quarter >= 4 || (series.quarter === 2 && inTwoMin);
  series.running = !startOnSnap;
  series.clockStart = startOnSnap ? "snap" : "ready";
  setPlayClock(series, PLAY_CLOCK.admin);
  return { yards, successive, runoff: 0, timeoutUsed: false, declined: false, expired: false };
}

// A field goal from here: the kick is the line of scrimmage plus 17 yards,
// and how often it is good from that far.
export function fieldGoal(series) {
  const dist = Math.round(GOAL_OPP - series.los + 17);
  const p = dist <= 32 ? 0.98 : dist <= 37 ? 0.95 : dist <= 42 ? 0.9 : dist <= 47 ? 0.83 : dist <= 51 ? 0.74 : dist <= 55 ? 0.72 : dist <= 59 ? 0.6 : dist <= 63 ? 0.4 : 0.08;
  return { dist, p };
}

// Whether a field goal is on offer from here: live possession with time left
// and within MAX_FG_DIST yards (68 yd, own 49).
export function canFieldGoal(series) {
  return !series.over && !series.pendingTry && series.clock > 0 && fieldGoal(series).dist <= MAX_FG_DIST;
}

export function kickFieldGoal(series, rng, opts = {}) {
  if (opts.getSet > 0) {
    const pre = runoff(series, opts.getSet);
    if (pre === "expired" || pre === "twoMinute" || pre === "quarter") return null;
  }
  const { dist, p } = fieldGoal(series);
  advanceClock(series, PLAY_TIME.fg, { live: true });
  series.deadBallTimeout = { off: false, def: false };
  const good = rng.chance(p);
  // NFL missed FG spot: spot of the kick (7 yards behind LOS), or own 20 if inside it.
  const oppSpot = good ? 35 : Math.max(20, clamp(GOAL_OPP - (series.los - 7), 1, GOAL_OPP - 1));
  endSeries(series, good ? "fg" : "fgMiss", good ? 3 : 0, good ? `The ${dist}-yard field goal is good.` : `The ${dist}-yard field goal is no good.`, { oppSpot });
  return good;
}

// A punt: about 42 net. One that would reach the end zone is a touchback,
// out to the 20, unless the coverage downs it inside the 10. Returns the
// net yards; series.over.touchback says when it was one.
const PUNT_PINNED = 0.5; // how often a punt headed for the end zone is downed inside the 10
export function punt(series, rng, opts = {}) {
  if (opts.getSet > 0) {
    const pre = runoff(series, opts.getSet);
    if (pre === "expired" || pre === "twoMinute" || pre === "quarter") return null;
  }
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
  advanceClock(series, PLAY_TIME.punt, { live: true });
  series.deadBallTimeout = { off: false, def: false };
  const oppSpot = touchback ? 20 : clamp(GOAL_OPP - (series.los + net), 1, GOAL_OPP - 1);
  endSeries(series, "punt", 0, touchback ? "Punted into the end zone: a touchback." : `Punted ${net} yards.`, { touchback, oppSpot });
  return net;
}

// Shared clock regime for a live series and situation goal:
//   "hurry"   — trailing/tied late in Q4 (<= 5:00) or Q2 score-before-half drill
//   "run-out" — leading late in Q4 (<= 5:00)
//   "normal"  — clock is not dictating play selection
export function clockRegime(series, goal = null) {
  if (!series || series.over) return { mode: "normal", need: null, goalLos: GOAL_OPP };
  const isHalf = series.quarter === 2 && ((goal && goal.kind === "score_half") || series.clock <= 120);
  if (isHalf) {
    const need = goal && goal.targetPoints >= 6 ? "td" : "fg";
    return { mode: "hurry", need, goalLos: need === "td" ? GOAL_OPP : FG_RANGE_LOS };
  }
  if (series.quarter === 4 && series.clock <= 300) {
    const margin = (series.us ?? 0) - (series.them ?? 0);
    if (margin > 0) return { mode: "run-out", need: "run-out", goalLos: GOAL_OPP };
    const need = margin <= -4 ? "td" : "fg";
    return { mode: "hurry", need, goalLos: need === "td" ? GOAL_OPP : FG_RANGE_LOS };
  }
  return { mode: "normal", need: null, goalLos: GOAL_OPP };
}

// Minimum between-play clock seconds needed to snap again on a running clock
// with zero timeouts, derived directly from TEMPO_CLOCK.hurry and SPIKE_SET_TIME.
export function hurryNextSnapFloor() {
  return Math.min(TEMPO_CLOCK.hurry.runoff, SPIKE_SET_TIME + PLAY_TIME.spike) + 1;
}

// Assess a projected pre-dice read or decision (`proj`) against the shared NFL
// clock rules in this file — zero duplicate constants in grading.js.
// `proj`: { gain = 0, td = false, oob = false, playTime = PLAY_TIME.pass, comp = 1, kind = "pass" }
export function clockAssessment(series, proj = {}, goal = null) {
  const regime = clockRegime(series, goal);
  if (regime.mode === "normal") {
    return { mode: "normal", need: null, fits: true, noNextSnap: false, stopOdds: 0, icesGame: false, canKneelNow: false };
  }

  const playTime = proj.playTime ?? PLAY_TIME.pass;
  const rem = Math.max(0, series.clock - playTime);
  const hitTwoMin = !series.twoMinute && (series.quarter === 2 || series.quarter === 4) && series.clock > 120 && rem <= 120;
  const gain = proj.gain ?? 0;
  const endLos = clamp(series.los + gain, 1, GOAL_OPP);
  const scoresTd = !!(proj.td || endLos >= GOAL_OPP);
  const nextDown = gain >= series.togo ? 1 : series.down + 1;
  const oobStops = !!(proj.oob && outOfBoundsStops({ quarter: series.quarter, clock: rem }));
  const stops = proj.kind === "away" || hitTwoMin || oobStops;

  if (regime.mode === "run-out") {
    const canKneelNow = canKneelOut(series);
    let icesGame = scoresTd;
    if (!icesGame && nextDown <= 4 && rem > 0) {
      const afterIfCaught = newSeries({
        quarter: series.quarter,
        clock: rem,
        los: endLos,
        down: nextDown,
        togo: nextDown === 1 ? Math.min(10, GOAL_OPP - endLos) : Math.max(1, series.togo - gain),
        timeouts: series.timeouts,
        oppTimeouts: series.oppTimeouts,
        us: series.us,
        them: series.them,
        running: !stops,
        clockStart: stops ? "snap" : "running",
        playClock: stops ? PLAY_CLOCK.admin : PLAY_CLOCK.normal,
        twoMinute: series.twoMinute || hitTwoMin,
      });
      icesGame = canKneelOut(afterIfCaught);
    }
    const stopOdds = proj.kind === "away" || oobStops ? 1 : clamp(1 - (proj.comp ?? 0.5), 0, 1);
    return { mode: "run-out", need: "run-out", fits: true, noNextSnap: false, rem, endLos, stopOdds, icesGame, canKneelNow, oobStops };
  }

  // Hurry / must-score regime.
  if (scoresTd) {
    return { mode: "hurry", need: regime.need, fits: true, noNextSnap: false, rem, endLos, playsNeeded: 0, secondsNeeded: 0, stops: true, runningAfter: false, oobStops };
  }

  const tos = series.timeouts ?? 0;
  const runningAfter = !stops && tos === 0;
  const twoMinStopsNext = runningAfter && !series.twoMinute && (series.quarter === 2 || series.quarter === 4) && rem > 120 && rem - TEMPO_CLOCK.hurry.runoff <= 120;
  const transition1 = !runningAfter ? 0 : twoMinStopsNext ? rem - 120 : TEMPO_CLOCK.hurry.runoff;
  const snapFloor = hurryNextSnapFloor();
  const noNextSnap = rem <= 0 || (runningAfter && !twoMinStopsNext && rem < snapFloor);

  // Count remaining plays and seconds needed with series.js's own times.
  const inFgRange = regime.need === "fg" && endLos >= FG_RANGE_LOS;
  let totalPlays;
  if (inFgRange) {
    totalPlays = 1; // just the field-goal snap (Rule 4-8-1: needs >= 1 s when snapped)
  } else {
    const yardsLeft = Math.max(0, regime.goalLos - endLos);
    const yardsPlays = Math.max(1, Math.ceil(yardsLeft / HURRY_CHUNK_YARDS));
    totalPlays = yardsPlays + (regime.need === "fg" ? 1 : 0);
  }
  const futureLive = Math.max(0, totalPlays - 1) * PLAY_TIME.pass;
  const secondsNeeded = transition1 + futureLive + 1;
  const fits = !noNextSnap && rem >= secondsNeeded;

  return {
    mode: "hurry",
    need: regime.need,
    fits,
    noNextSnap,
    rem,
    endLos,
    playsNeeded: totalPlays,
    secondsNeeded,
    stops,
    runningAfter,
    oobStops,
    hitTwoMin,
  };
}
