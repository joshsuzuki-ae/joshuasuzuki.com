import { CENTER_X, GOAL_OPP } from "./field.js";
import { clamp } from "./geom.js";
import {
  QUARTER,
  PLAY_CLOCK,
  SPIKE_SET_TIME,
  clockText,
  spotText,
  newSeries,
  runoff,
  callTimeout,
  applyPlay,
  applyTry,
  canSpike,
  spike,
  canKneel,
  kneel,
  canKneelOut,
  canFieldGoal,
  kickFieldGoal,
  punt,
} from "./series.js";
import { RAW_SITUATIONS } from "./situations-data.js";
import { createRng } from "./rng.js";
import { nflScores } from "./scores.js";

// Continuous situation and game rules shared by QB1, First Person, and HC1.
// Supports single-drive drills (two-minute, 13 seconds) and multi-possession
// continuous games (two-score comebacks, four-minute clock drills, full
// quarters/halves) with kickoffs, onside kicks, opponent possessions using
// the same NFL clock rules and both sides' timeouts, halftime rollover, and
// final-whistle evaluation.
//
// Off by default for the Daily Five: Daily code does not import this module.

const ONSIDE_RECOVER = 0.075; // 2024-2025 NFL declared onside recovery rate (8/107)
const TOUCHBACK_SPOT = 35; // 2026 NFL Rule 6-1-5 Dynamic Kickoff touchback

// Normalize either a raw real-nfl-situations.json entry or an already-shaped
// Situation into the canonical shared shape used by QB1, First Person, and HC1.
export function normalizeSituation(raw) {
  if (raw && raw.start && raw.goal) return raw;
  const quarter = raw.quarter ?? 4;
  const clockSec = raw.clockSeconds ?? 120;
  let us = raw.scoreFor;
  let them = raw.scoreAgainst;
  if (us == null && them == null) {
    const needRanges = { "run-out": [1, 8], fg: [-3, 0], td: [-7, -3], "td+2": [-8, -8], "two-scores": [-14, -9] };
    const marginRange = raw.need && needRanges[raw.need] ? needRanges[raw.need] : null;
    const drawn = nflScores(createRng(`sit:${raw.id || "default"}:${quarter}:${clockSec}:${raw.need || ""}`), {
      quarter,
      clock: clockSec,
      maxMargin: 10,
      marginRange,
    });
    us = drawn.us;
    them = drawn.them;
  } else {
    us = us ?? 0;
    them = them ?? 0;
  }
  const need = raw.need || (us > them ? "run-out" : "td");
  const isHalf = quarter === 2;
  let goalKind;
  let tryChoice = false;
  let targetPoints = null;
  if (isHalf) {
    goalKind = "score_half";
    targetPoints = need === "td" || need === "td+2" ? 6 : 3;
  } else if (need === "run-out") {
    goalKind = "hold_lead";
  } else if (need === "two-scores") {
    goalKind = "tie_or_win";
    tryChoice = true;
  } else if (need === "td+2") {
    goalKind = "tie_or_win";
    tryChoice = true;
  } else if (need === "td") {
    goalKind = them - us >= 7 ? "tie_or_win" : "win";
    tryChoice = true;
  } else {
    // need === "fg": tied means FG wins; trailing by 3 means FG ties (or TD wins).
    goalKind = us < them ? "tie_or_win" : "win";
  }
  const category = raw.kind || raw.category || (need === "run-out" ? "run-out" : need === "two-scores" ? "comeback" : "two-minute");
  return {
    id: raw.id,
    kind: category,
    category,
    title: raw.title,
    subtitle: raw.game || raw.subtitle || "",
    season: raw.season ?? null,
    game: raw.game || "",
    date: raw.date || "",
    offense: raw.offense || "OFF",
    defense: raw.defense || "DEF",
    need,
    difficulty: raw.difficulty ?? 3,
    brief: raw.drillNote || raw.brief || "",
    outcome: raw.outcome || "",
    start: {
      quarter,
      clock: raw.clockSeconds ?? 120,
      us,
      them,
      timeouts: raw.timeoutsFor ?? 3,
      oppTimeouts: raw.timeoutsAgainst ?? 3,
      los: raw.yardLine ?? 25,
      down: raw.down ?? 1,
      togo: raw.distance ?? Math.min(10, GOAL_OPP - (raw.yardLine ?? 25)),
      ballX: raw.ballX ?? CENTER_X,
      running: !!raw.running,
      clockStart: raw.running ? "running" : "snap",
      playClock: raw.running ? PLAY_CLOCK.normal : PLAY_CLOCK.admin,
    },
    goal: {
      kind: goalKind,
      endQuarter: isHalf ? 2 : 4,
      targetPoints,
      tryChoice,
      singleDrive: false,
    },
    tags: [
      `q${quarter}`,
      category,
      need,
    ],
  };
}

// All 30 verified real NFL situational drills (10 two-minute, 10 run-out, 10 comeback).
export const SITUATIONS = RAW_SITUATIONS.map(normalizeSituation);

export function getSituation(id) {
  return SITUATIONS.find((s) => s.id === id) || null;
}

export function listSituations(category = null) {
  return category ? SITUATIONS.filter((s) => s.category === category) : SITUATIONS.slice();
}

export function endQuarterOf(situation) {
  if (situation && situation.goal && situation.goal.endQuarter) return situation.goal.endQuarter;
  return situation && situation.goal && situation.goal.kind === "score_half" ? 2 : 4;
}

// Start a continuous situation or game. Returns the match state holding the
// active offensive `series` plus multi-possession clock/score/drive history.
export function startSituation(rawSituation, opts = {}) {
  const situation = normalizeSituation(rawSituation);
  const goal = situation.goal || { kind: "win" };
  const start = {
    ...situation.start,
    tryChoice: goal.tryChoice !== undefined ? !!goal.tryChoice : !!opts.tryChoice,
    ...(opts.start || {}),
  };
  const series = newSeries(start);
  return {
    situation,
    series,
    possession: 1,
    quarter: series.quarter,
    clock: series.clock,
    us: series.us,
    them: series.them,
    startUs: series.us,
    startThem: series.them,
    timeouts: series.timeouts,
    oppTimeouts: series.oppTimeouts,
    twoMinute: series.twoMinute,
    endQuarter: endQuarterOf(situation),
    drives: [],
    over: null,
  };
}

// Shared deterministic defensive timeout policy: should the defense (the side
// holding `series.oppTimeouts`) burn a timeout right now while the clock is
// running after an in-bounds play or kneel?
export function shouldDefenseCallTimeout(series) {
  if (!series || series.over || series.pendingTry || !series.running) return false;
  if (series.oppTimeouts <= 0 || series.deadBallTimeout.def) return false;
  const clock = series.clock;
  if (clock <= 3) return false;

  // Don't burn a timeout just above the two-minute warning when the 2MW will
  // stop the clock for free within one play clock (Rule 4-4-h).
  const freeTwoMinuteSoon = !series.twoMinute && (series.quarter === 2 || series.quarter === 4) && clock > 120 && clock <= 160;
  if (freeTwoMinuteSoon) return false;

  const offenseLead = series.us - series.them;
  if (series.quarter === 4) {
    // Defense only burns timeouts when trailing or tied (needs the ball back).
    if (offenseLead < 0) return false;
    // Down 2+ scores late: urgently stop the clock as soon as inside 4:00.
    if (offenseLead >= 9 && clock <= 240) return true;
    // On 4th down inside 3:00, stop the clock so offense can't bleed 40 s before kicking.
    if (series.down === 4 && clock <= 180) return true;
    // After the two-minute warning, stop the clock whenever the offense could
    // otherwise bleed most or all of the remaining time.
    if (series.twoMinute || clock <= 120) {
      const downsLeft = 4 - series.down + 1;
      if (downsLeft * 38 >= clock - 20) return true;
    }
    return false;
  }

  // Q2: force a punt or stop a 3rd-and-long in their end to get a pre-half shot.
  if (series.quarter === 2) {
    if (series.down === 4 && clock <= 75 && clock >= 15 && series.los < 60) return true;
    if (series.down === 3 && clock <= 55 && clock >= 20 && series.togo >= 7 && series.los < 45) return true;
  }
  return false;
}

export function maybeDefenseTimeout(series) {
  if (!shouldDefenseCallTimeout(series)) return false;
  return callTimeout(series, "def");
}

// Legal clock and special-teams actions on the current series state.
export function availableClockActions(series, situation = null) {
  if (!series) {
    return { timeout: false, spike: false, kneel: false, canKneelOut: false, fg: false, punt: false, pendingTry: false, canOnside: false };
  }
  const live = !series.over && !series.pendingTry;
  // 2026 NFL Rule 6-1-6: any team may declare an onside kick at any time.
  const canOnside = !!(
    series.over &&
    (series.over.kind === "td" || series.over.kind === "fg") &&
    series.clock > 0 &&
    (!situation || series.quarter <= endQuarterOf(situation))
  );
  return {
    timeout: live && series.timeouts > 0 && !series.deadBallTimeout.off,
    spike: canSpike(series),
    kneel: canKneel(series),
    canKneelOut: series.quarter === 4 && series.us > series.them && canKneelOut(series),
    fg: canFieldGoal(series),
    punt: live && series.down === 4 && series.los < 75,
    pendingTry: !!series.pendingTry,
    canOnside,
  };
}

function isAtFinalWhistle(game) {
  if (!game) return false;
  if (game.quarter > game.endQuarter) return true;
  if (game.quarter === game.endQuarter && game.clock <= 0 && (!game.series || !game.series.pendingTry)) return true;
  return false;
}

// Judge the situation at the final whistle (not mid-game). Returns null while
// the situation is still live.
export function evaluateSituation(game) {
  if (!game) return null;
  const singleDone = !!(game.situation && game.situation.goal && game.situation.goal.singleDrive && !game.series);
  if (!game.over && !isAtFinalWhistle(game) && !singleDone) return null;

  const goal = (game.situation && game.situation.goal) || { kind: "win" };
  const us = game.us;
  const them = game.them;
  const margin = us - them;
  const ourDrives = game.drives.filter((d) => d.side === "us");
  const plays = ourDrives.reduce((sum, d) => sum + d.plays, 0);

  let status;
  let achieved;
  let reason;
  if (goal.kind === "score_half") {
    const scored = us - game.startUs;
    const allowed = them - game.startThem;
    const target = goal.targetPoints ?? 3;
    if (scored >= target && scored >= allowed) {
      status = "win";
      achieved = true;
      reason = scored >= 6 ? `Scored ${scored} before the half.` : `Put ${scored} on the board before halftime.`;
    } else if (scored > 0 && scored >= allowed) {
      status = "tie";
      achieved = false;
      reason = `Put ${scored} on the board before halftime (short of the ${target}-point target).`;
    } else if (scored > 0) {
      status = "tie";
      achieved = false;
      reason = `Scored ${scored}, but gave back ${allowed} before the half.`;
    } else {
      status = "loss";
      achieved = false;
      reason = "Came away empty before halftime.";
    }
  } else {
    status = margin > 0 ? "win" : margin === 0 ? "tie" : "loss";
    if (goal.kind === "tie_or_win") achieved = margin >= 0;
    else achieved = margin > 0;

    if (status === "win") {
      reason = goal.kind === "hold_lead" ? `Closed it out, ${us}-${them}.` : `Won it, ${us}-${them}.`;
    } else if (status === "tie") {
      reason = goal.kind === "tie_or_win" ? `Tied ${us}-${them} — forced overtime.` : `Finished tied ${us}-${them}, short of the win.`;
    } else {
      reason = `Fell short, ${us}-${them}.`;
    }
  }

  return {
    status,
    achieved,
    us,
    them,
    margin,
    possessions: game.possession,
    drives: game.drives.slice(),
    plays,
    reason,
    summary: `${reason} (${game.possession} ${game.possession === 1 ? "possession" : "possessions"}, ${plays} offensive ${plays === 1 ? "play" : "plays"}).`,
  };
}

function advanceGameClockSimple(game, seconds) {
  if (seconds <= 0) return;
  const before = game.clock;
  const after = before - seconds;
  if (after <= 0 && (game.quarter === 1 || game.quarter === 3)) {
    game.quarter += 1;
    game.clock = QUARTER;
    game.twoMinute = false;
    return;
  }
  if (!game.twoMinute && (game.quarter === 2 || game.quarter === 4) && before > 120 && after <= 120) {
    game.twoMinute = true;
  }
  game.clock = Math.max(0, after);
}

// Simulate a kickoff or onside kick after a score (2026 NFL Rule 6-1-5 & 6-1-6).
function resolveKickoff(game, rng, { onside = false, side = "us" } = {}) {
  if (onside) {
    const recovered = rng.chance(ONSIDE_RECOVER);
    if (recovered) {
      // Rule 4-3-1(b): game clock does not start on a kicking-team recovery
      // prior to other legal touching.
      return {
        kind: "onside",
        recovered: true,
        spot: 45,
        note: side === "us" ? "Onside kick recovered at your 45!" : "Opponent recovered the onside kick at their 45.",
      };
    }
    advanceGameClockSimple(game, 3);
    return {
      kind: "onside",
      recovered: false,
      spot: 55,
      note: side === "us" ? "Onside kick failed; opponent takes over at your 45." : "Opponent's onside kick failed; you take over at their 45.",
    };
  }
  // Normal Dynamic Kickoff: 35% touchback to 35 (0 s), 65% return to ~29 (~4 s).
  const touchback = rng.chance(0.35);
  if (touchback) {
    return {
      kind: "kickoff",
      touchback: true,
      spot: TOUCHBACK_SPOT,
      note: side === "us" ? "Kickoff touchback to their 35." : "Kickoff touchback to your 35.",
    };
  }
  const spot = clamp(Math.round(rng.gauss(29, 5)), 18, 45);
  advanceGameClockSimple(game, 4);
  return {
    kind: "kickoff",
    touchback: false,
    spot,
    note: side === "us" ? `Kickoff returned to their ${spot}.` : `Kickoff returned to your ${spot}.`,
  };
}

// Roll a single synthetic scrimmage play for the opponent's possession.
function rollOpponentPlay(opp, rng, { hurry, lateLead }) {
  const passChance = lateLead ? 0.18 : hurry ? 0.88 : opp.down >= 3 && opp.togo >= 6 ? 0.78 : 0.54;
  if (!rng.chance(passChance)) {
    const t = rng.int(4, 6);
    if (rng.chance(0.012)) return { kind: "run", yards: Math.round(rng.gauss(2, 2)), turnover: true, t };
    let yards = Math.round(rng.gauss(lateLead ? 3.8 : 4.3, 3.6));
    if (rng.chance(0.07)) yards += rng.int(8, 18);
    yards = clamp(yards, -4, GOAL_OPP - opp.los);
    const oob = hurry && rng.chance(0.22);
    return { kind: "run", yards, oob, td: opp.los + yards >= GOAL_OPP, t };
  }
  const t = rng.int(4, 6);
  const roll = rng.next();
  if (roll < 0.065) {
    const loss = -rng.int(5, 9);
    return { kind: "sack", yards: loss, t: t + 1 };
  }
  if (roll < (lateLead ? 0.075 : 0.095)) {
    const air = clamp(opp.los + rng.int(8, 22), 1, GOAL_OPP - 1);
    return { kind: "int", yards: 0, spotY: air, touchback: air >= GOAL_OPP - 2, t };
  }
  if (roll < 0.37) {
    return { kind: "incomplete", yards: 0, t: rng.int(3, 5) };
  }
  let yards = Math.round(rng.gauss(hurry ? 11.5 : 9.8, 6.5));
  if (rng.chance(0.08)) yards += rng.int(12, 24);
  yards = clamp(yards, 1, GOAL_OPP - opp.los);
  const oob = hurry ? rng.chance(0.32) : rng.chance(0.14);
  return { kind: "complete", yards, oob, td: opp.los + yards >= GOAL_OPP, t };
}

// Simulate the opponent's full possession on top of `series.js` so every NFL
// timing rule (two-minute warning, Q1/Q3 rollover, OOB windows, kneel-out,
// both sides' timeouts, 4th-down kicks) matches our own possessions identically.
export function resolveOpponentPossession(game, startSpot, rng, opts = {}) {
  const useTimeouts = opts.useTimeouts !== false;
  const startClock = game.clock;
  const startQuarter = game.quarter;
  const startOurTO = game.timeouts;
  const startOppTO = game.oppTimeouts;

  // Swap perspectives: inside `opp`, `us` = opponent, `them` = us,
  // `timeouts` = opponent's offensive TOs, `oppTimeouts` = our defensive TOs.
  const opp = newSeries({
    quarter: game.quarter,
    clock: game.clock,
    los: clamp(startSpot, 1, GOAL_OPP - 1),
    down: 1,
    togo: Math.min(10, GOAL_OPP - clamp(startSpot, 1, GOAL_OPP - 1)),
    timeouts: game.oppTimeouts,
    oppTimeouts: game.timeouts,
    us: game.them,
    them: game.us,
    running: false,
    clockStart: "snap",
    playClock: PLAY_CLOCK.admin,
    twoMinute: game.twoMinute,
    tryChoice: true,
  });

  let kneltOut = false;
  let realPlays = 0;
  let oppTry = null;
  let guard = 0;
  while (!opp.over && guard++ < 40) {
    if (opp.pendingTry) {
      const margin = opp.us - opp.them;
      const goTwo = margin === -2 || margin === 1 || (opp.quarter === 4 && opp.clock <= 180 && (margin === -5 || margin === -1));
      oppTry = applyTry(opp, goTwo ? "two" : "pat", rng);
      break;
    }

    const margin = opp.us - opp.them;
    const oppLateLead = margin > 0 && opp.quarter === 4 && opp.clock <= 300;
    const oppHurry = (opp.quarter === 4 && opp.clock <= 180 && margin <= 0) || (opp.quarter === 2 && opp.clock <= 105);

    // Victory formation: if the opponent leads late and can kneel out the game, they do.
    if (oppLateLead && canKneelOut(opp)) {
      if (opp.running) {
        runoff(opp, "milk");
        if (opp.over) {
          kneltOut = true;
          break;
        }
      }
      kneel(opp);
      kneltOut = true;
      if (!opp.over && useTimeouts) maybeDefenseTimeout(opp);
      continue;
    }

    // Between-play clock advance when the clock is running.
    if (opp.running || opp.clockStart === "ready") {
      if (oppHurry) {
        if (opp.clock <= 35 && opp.timeouts > 0) {
          callTimeout(opp, "off");
        } else if (opp.clock <= 22 && opp.down <= 3 && canSpike(opp)) {
          spike(opp, { getSet: Math.min(SPIKE_SET_TIME, Math.max(4, opp.clock - 3)) });
          continue;
        } else {
          runoff(opp, "hurry");
        }
      } else if (oppLateLead) {
        runoff(opp, "milk");
      } else {
        runoff(opp, "normal");
      }
      if (opp.over) break;
    }

    // End-of-half / end-of-game field-goal window before time expires.
    const lateClockFg =
      (opp.quarter === 4 || opp.quarter === 2) &&
      opp.clock <= 12 &&
      opp.los >= 60 &&
      (opp.quarter === 2 || (margin >= -3 && margin <= 0));
    if (lateClockFg) {
      kickFieldGoal(opp, rng);
      break;
    }

    // Fourth-down decision.
    if (opp.down === 4) {
      const mustGoTd = opp.quarter === 4 && opp.clock <= 210 && margin < -3;
      const mustGoAny = opp.quarter === 4 && opp.clock <= 210 && margin < 0 && opp.los < 60;
      const kickRange = opp.los >= 63 || (opp.los >= 59 && opp.quarter === 4 && opp.clock <= 60 && margin >= -3 && margin <= 0);
      if (!mustGoTd && kickRange) {
        kickFieldGoal(opp, rng);
        break;
      }
      if (!mustGoTd && !mustGoAny) {
        punt(opp, rng);
        break;
      }
    }

    const play = rollOpponentPlay(opp, rng, { hurry: oppHurry, lateLead: oppLateLead });
    realPlays += 1;
    applyPlay(opp, play, { playTime: play.t });
    if (opp.over) break;

    // Our defensive timeout check while opponent has the ball.
    if (!opp.pendingTry && useTimeouts) maybeDefenseTimeout(opp);

    // Stop if we crossed past the situation's target quarter (e.g. Q2 drill).
    if (opp.quarter > game.endQuarter) break;
  }

  // Resolve any leftover pendingTry before syncing.
  if (opp.pendingTry) {
    const margin = opp.us - opp.them;
    const goTwo = margin === -2 || margin === 1;
    oppTry = applyTry(opp, goTwo ? "two" : "pat", rng);
  }

  // Un-swap back into game state.
  game.quarter = opp.quarter;
  game.clock = opp.clock;
  game.twoMinute = opp.twoMinute;
  game.them = opp.us;
  game.us = opp.them;
  game.oppTimeouts = opp.timeouts;
  game.timeouts = opp.oppTimeouts;

  const ourTimeoutsUsed = startOurTO - game.timeouts;
  const oppTimeoutsUsed = startOppTO - game.oppTimeouts;
  const timeUsed = (opp.quarter - startQuarter) * QUARTER + (startClock - opp.clock);
  const yards = Math.round(opp.los - startSpot);
  const kind = opp.over ? opp.over.kind : "clock";
  const pointsScored = Math.max(0, opp.points);

  // Determine where we get the ball back if the game continues.
  let nextLos = 25;
  let returnKick = null;
  if (kind === "td" || kind === "fg") {
    if (!isAtFinalWhistle(game) && !(game.quarter === 2 && game.clock <= 0)) {
      returnKick = resolveKickoff(game, rng, { onside: false, side: "them" });
      nextLos = returnKick.spot;
    }
  } else if (kind === "safety") {
    nextLos = 35;
  } else if (opp.over && opp.over.oppSpot !== undefined) {
    nextLos = clamp(opp.over.oppSpot, 1, GOAL_OPP - 1);
  } else {
    nextLos = clamp(GOAL_OPP - opp.los, 1, GOAL_OPP - 1);
  }

  const toText = ourTimeoutsUsed > 0 ? ` (${ourTimeoutsUsed} of your timeouts used)` : "";
  const tryText = oppTry
    ? oppTry.kind === "two"
      ? oppTry.good ? " (2-pt good)" : " (2-pt failed)"
      : oppTry.good ? " (PAT good)" : " (PAT missed)"
    : "";
  let note;
  // At the final whistle, or halftime, nobody takes over.
  const done = isAtFinalWhistle(game) || (game.quarter === 2 && game.clock <= 0);
  const drove = yards > 0 ? `drove ${yards} yard${yards === 1 ? "" : "s"} in ${clockText(timeUsed)} for` : `took ${clockText(timeUsed)} to score`;
  if (kneltOut && kind === "clock") {
    note = realPlays > 0
      ? `Opponent ran ${realPlays} play${realPlays === 1 ? "" : "s"} (${Math.max(0, yards)} yds)${toText}, then knelt out the final clock (${clockText(timeUsed)} total).`
      : `Opponent knelt out the final ${clockText(timeUsed)}${toText}.`;
  } else if (kind === "td") {
    note = `Opponent ${drove} a touchdown${tryText}.`;
  } else if (kind === "fg") {
    note = `Opponent ${drove} a field goal.`;
  } else if (kind === "fgMiss") {
    note = `Opponent missed a field goal after ${clockText(timeUsed)}${toText}${done ? "" : `; you take over at ${spotText(nextLos)}`}.`;
  } else if (kind === "punt") {
    note = `Opponent ${opp.plays.length <= 3 ? "went 3-and-out" : `ran ${opp.plays.length} plays`} in ${clockText(timeUsed)}${toText} and punted${done ? "" : ` to ${spotText(nextLos)}`}.`;
  } else if (kind === "int" || kind === "fumble") {
    note = `Your defense forced a ${kind === "int" ? "turnover (INT)" : "fumble"} after ${clockText(timeUsed)}${done ? "" : ` — ball at ${spotText(nextLos)}`}!`;
  } else if (kind === "safety") {
    note = `Your defense recorded a safety after ${clockText(timeUsed)}${done ? "" : `; free kick to ${spotText(nextLos)}`}!`;
  } else if (kind === "downs") {
    note = `Your defense got a stop on downs after ${clockText(timeUsed)}${toText}${done ? "" : ` — ball at ${spotText(nextLos)}`}!`;
  } else if (opp.us < opp.them) {
    note = `Time ran out on the opponent's drive after ${opp.plays.length} play${opp.plays.length === 1 ? "" : "s"} (${Math.max(0, yards)} yds, ${clockText(timeUsed)})${toText}.`;
  } else {
    note = `Opponent ran out the remaining ${clockText(timeUsed)}${toText}.`;
  }

  const summary = {
    side: "them",
    startQuarter,
    startClock,
    endQuarter: game.quarter,
    endClock: game.clock,
    startSpot,
    plays: opp.plays.length,
    yards,
    timeUsed: Math.max(0, timeUsed),
    ourTimeoutsUsed,
    oppTimeoutsUsed,
    outcome: kind,
    points: pointsScored,
    nextLos,
    returnKick,
    note,
  };
  game.drives.push(summary);
  return summary;
}

// Advance the continuous game once `game.series.over` is set (and any
// pendingTry has been resolved). Handles final whistle, halftime rollover,
// kickoff / onside kick, opponent possession (with clock burn & our defensive
// timeouts), and starting our next offensive possession.
export function advancePossession(game, rng, opts = {}) {
  if (!game || game.over) return { kind: "final", kickoff: null, opponentDrive: null, over: game ? game.over : null };
  const s = game.series;
  if (!s || !s.over) return { kind: "live", series: s };

  // Sync game state from our finished possession and archive it.
  game.quarter = s.quarter;
  game.clock = s.clock;
  game.us = s.us;
  game.them = s.them;
  game.timeouts = s.timeouts;
  game.oppTimeouts = s.oppTimeouts;
  game.twoMinute = s.twoMinute;
  game.drives.push({
    side: "us",
    possession: game.possession,
    startQuarter: s.startQuarter,
    startClock: s.startClock,
    endQuarter: s.quarter,
    endClock: s.clock,
    startLos: s.startLos,
    endLos: s.los,
    plays: s.plays.length,
    points: s.points,
    over: s.over,
  });

  // 1. Final whistle already reached at end of our possession.
  if (isAtFinalWhistle(game)) {
    game.series = null;
    game.over = evaluateSituation(game);
    return { kind: "final", kickoff: null, opponentDrive: null, over: game.over };
  }

  // 2. Halftime rollover when a continuous game crosses from Q2 into Q3.
  if (game.quarter === 2 && game.clock <= 0 && game.endQuarter > 2) {
    game.quarter = 3;
    game.clock = QUARTER;
    game.timeouts = 3;
    game.oppTimeouts = 3;
    game.twoMinute = false;
    const oppDrive = resolveOpponentPossession(game, TOUCHBACK_SPOT, rng, opts);
    if (isAtFinalWhistle(game)) {
      game.series = null;
      game.over = evaluateSituation(game);
      return { kind: "final", kickoff: null, opponentDrive: oppDrive, over: game.over };
    }
    game.possession += 1;
    game.series = newSeries({
      quarter: game.quarter,
      clock: game.clock,
      los: oppDrive.nextLos,
      timeouts: game.timeouts,
      oppTimeouts: game.oppTimeouts,
      us: game.us,
      them: game.them,
      twoMinute: game.twoMinute,
      tryChoice: !!(game.situation.goal && game.situation.goal.tryChoice),
    });
    return { kind: "nextPossession", halftime: true, kickoff: null, opponentDrive: oppDrive, series: game.series, prevOver: s.over };
  }

  // 3. Single-drive mode short-circuit: trailing after losing the ball ends it immediately.
  const singleDrive = !!(game.situation.goal && game.situation.goal.singleDrive);
  if (singleDrive && game.us < game.them && s.over.kind !== "td" && s.over.kind !== "fg") {
    game.series = null;
    game.over = evaluateSituation(game);
    return { kind: "final", kickoff: null, opponentDrive: null, over: game.over };
  }

  // 4. Kickoff / onside kick or turnover/punt field position for the opponent.
  let kickoff = null;
  let oppSpot;
  if (s.over.kind === "td" || s.over.kind === "fg") {
    // 2026 NFL Rule 6-1-6: any team may declare an onside kick at any time.
    const canOnside = game.clock > 0;
    const triedOnside = !!(opts.onside && canOnside);
    kickoff = resolveKickoff(game, rng, { onside: triedOnside, side: "us" });
    if (triedOnside && game.drives.length) {
      game.drives[game.drives.length - 1].kickoff = kickoff;
    }
    if (isAtFinalWhistle(game)) {
      game.series = null;
      game.over = evaluateSituation(game);
      return { kind: "final", kickoff, opponentDrive: null, over: game.over, prevOver: s.over };
    }
    if (kickoff.recovered) {
      game.possession += 1;
      game.series = newSeries({
        quarter: game.quarter,
        clock: game.clock,
        los: kickoff.spot,
        timeouts: game.timeouts,
        oppTimeouts: game.oppTimeouts,
        us: game.us,
        them: game.them,
        twoMinute: game.twoMinute,
        tryChoice: !!(game.situation.goal && game.situation.goal.tryChoice),
      });
      return { kind: "onsideRecovered", kickoff, opponentDrive: null, series: game.series, prevOver: s.over };
    }
    oppSpot = kickoff.spot;
  } else if (s.over.kind === "safety") {
    oppSpot = clamp(Math.round(rng.gauss(38, 6)), 25, 55);
    advanceGameClockSimple(game, 5);
  } else {
    oppSpot = clamp(s.over.oppSpot ?? (GOAL_OPP - s.los), 1, GOAL_OPP - 1);
  }

  if (isAtFinalWhistle(game)) {
    game.series = null;
    game.over = evaluateSituation(game);
    return { kind: "final", kickoff, opponentDrive: null, over: game.over, prevOver: s.over };
  }

  // 5. Opponent's possession (same clock rules + our defensive timeouts).
  const opponentDrive = resolveOpponentPossession(game, oppSpot, rng, opts);

  // 6. Final whistle (or single-drive drill complete) check.
  if (isAtFinalWhistle(game) || singleDrive) {
    game.series = null;
    game.over = evaluateSituation(game);
    return { kind: "final", kickoff, opponentDrive, over: game.over, prevOver: s.over };
  }

  // 7. Halftime check if opponent's drive expired Q2 in a multi-half game.
  let halftime = false;
  let nextLos = opponentDrive.nextLos;
  if (game.quarter === 2 && game.clock <= 0 && game.endQuarter > 2) {
    halftime = true;
    game.quarter = 3;
    game.clock = QUARTER;
    game.timeouts = 3;
    game.oppTimeouts = 3;
    game.twoMinute = false;
    nextLos = TOUCHBACK_SPOT;
  }

  // 8. Ball comes back to us for the next possession.
  game.possession += 1;
  game.series = newSeries({
    quarter: game.quarter,
    clock: game.clock,
    los: clamp(nextLos, 1, GOAL_OPP - 1),
    timeouts: game.timeouts,
    oppTimeouts: game.oppTimeouts,
    us: game.us,
    them: game.them,
    twoMinute: game.twoMinute,
    tryChoice: !!(game.situation.goal && game.situation.goal.tryChoice),
  });
  return { kind: "nextPossession", halftime, kickoff, opponentDrive, series: game.series, prevOver: s.over };
}

// Snapshot the current series clock/score state + situation goal into the
// opt-in `state.clockCtx` shape consumed by `clock-grade.js` and `grading.js`.
export function clockContextOf(series, situation = null) {
  if (!series) return null;
  return {
    series: {
      quarter: series.quarter,
      clock: series.clock,
      down: series.down,
      togo: series.togo,
      los: series.los,
      us: series.us,
      them: series.them,
      timeouts: series.timeouts,
      oppTimeouts: series.oppTimeouts,
      twoMinute: !!series.twoMinute,
      running: !!series.running,
      clockStart: series.clockStart || "snap",
      playClock: series.playClock ?? PLAY_CLOCK.normal,
    },
    goal: situation && situation.goal ? { ...situation.goal } : null,
    need: situation ? situation.need || null : null,
  };
}
