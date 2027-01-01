import { FIELD_WIDTH, GOAL_OPP } from "./field.js";
import { clamp } from "./geom.js";
import { ROUTES } from "./routes.js";
import { PLAY_TIME, playDuration, clockRegime, clockAssessment, clockText, outOfBoundsStops } from "./series.js";
import { SOUND_SHARE, SOUND_INT, readWorth } from "./read-ladder.js";
import { caughtEnough, ANSWER_WORTH } from "./key-answer.js";
import { thrownWhistle } from "./key-clock.js";

// Opt-in clock-aware grading for Situations mode (off by default for Daily
// Five and First Person unless `state.clockCtx` is attached).
//
// Three invariants:
// 1. Never grades the dice result: throws are judged from the read's pre-dice
//    oracle odds and route geometry, caught or dropped.
// 2. Taking the middle with 0 timeouts is not penalized by itself — only when
//    the plays and seconds still needed no longer fit the clock left (either
//    leaving no next snap at all, or while a clock-legal read of comparable
//    worth was sound).
// 3. Uses zero clock constants of its own: every duration, runoff, spike set
//    time, FG range, and kneel-out test comes from series.js. How long a
//    read's play lasts on the measured clock is the answer key's (`rd.span`).

const SIDELINE_ROUTES = new Set([
  "out", "quickOut", "speedOut", "sail", "corner", "comeback",
  "fade", "flat", "arrow", "whip", "wheel", "swing", "stickOut", "go", "outUp",
]);
const SIDELINE_BAND = 7.5; // yards from sideline (outside the numbers)
const PAINT_OOB_BAND = 2.8; // yards from sideline where a settled outlet can still step out
// On the measured bodies a man running hard for the sideline (faster than
// `outward` yd/s at the release) carries on out of bounds from further in
// when the clock has to stop: caught within `seconds` of it at that speed,
// about two times in three.
export const CARRY_OUT = { outward: 4, seconds: 2 };
const RUN_OUT_STOP_WEIGHT = 0.85;
const RUN_OUT_HIGH_STOP = 0.45;
const MEASURED = { physics: 2 }; // only reads timed on the measured clock carry `span`

// Pre-dice lateral catch coordinate for a read, interpolated along its route
// waypoints at `los + air`.
function routeEndX(state, p, air) {
  if (!p) return FIELD_WIDTH / 2;
  const pts = p.route && p.route.pts;
  if (!pts || !pts.length) return p.x;
  const targetY = state.los + air;
  const start = p.home || p;
  let prev = { x: start.x, y: start.y };
  for (const pt of pts) {
    if (pt.y >= targetY && pt.y > prev.y + 0.01) {
      const f = clamp((targetY - prev.y) / (pt.y - prev.y), 0, 1);
      return prev.x + (pt.x - prev.x) * f;
    }
    prev = pt;
  }
  return pts[pts.length - 1].x;
}

// Whether a read's route works to the sideline out-of-bounds zone (pre-dice).
// When evaluating the actual throw made, follows what the receiver was doing
// at release (at the paint and able to step out, or settled/working back inside).
export function routeGetsOutOfBounds(state, rd) {
  if (rd && rd.oob !== undefined) return !!rd.oob;
  const p = rd && state.byId ? state.byId[rd.id] : null;
  const rKey = (rd && rd.route) || (p && p.route ? p.route.key : p && p.routeKey);
  const ti = state && state.throwInfo;
  if (ti && ti.targetClock && rd && ti.targetId === rd.id) {
    const tc = ti.targetClock;
    if (tc.workingBack) return false;
    if (tc.settled) return tc.edge <= PAINT_OOB_BAND;
    const nearEdge = Math.min(tc.edge, tc.aimEdge);
    if (state.physics === 2 && tc.stopClock && tc.outward > CARRY_OUT.outward && tc.aimEdge <= CARRY_OUT.seconds * tc.outward) return true;
    if (SIDELINE_ROUTES.has(rKey)) {
      return tc.stopClock
        ? nearEdge <= SIDELINE_BAND
        : nearEdge <= PAINT_OOB_BAND || (tc.outward > 1.5 && tc.aimEdge <= SIDELINE_BAND);
    }
    return tc.outward > 1.5 && nearEdge <= PAINT_OOB_BAND;
  }
  if (!SIDELINE_ROUTES.has(rKey)) return false;
  const x = routeEndX(state, p, Math.max(0, (rd && rd.air) ?? 0));
  return Math.min(x, FIELD_WIDTH - x) <= SIDELINE_BAND;
}

// Pre-dice clock assessment for a candidate read `rd` on `state`.
export function readClockInfo(state, rd, clockCtx) {
  const air = Math.max(0, (rd && rd.air) ?? 0);
  const comp = rd && typeof rd.comp === "number" ? rd.comp : 0.5;
  const expGain = comp > 0 && rd && typeof rd.ypa === "number" ? Math.max(air, rd.ypa / comp) : air;
  const td = state.los + air >= GOAL_OPP || state.los + expGain >= GOAL_OPP;
  const oob = routeGetsOutOfBounds(state, rd);
  const idealT = rd && typeof rd.idealT === "number" ? rd.idealT : 2.0;
  // (On the measured clock the key timed it: windup, flight and carry.)
  const playTime = rd && Number.isFinite(rd.span) ? playDuration(idealT + rd.span, MEASURED) : playDuration(idealT + Math.min(2.0, air / 20));
  return clockAssessment(
    clockCtx.series,
    { gain: expGain, td, oob, playTime, comp, kind: "pass" },
    clockCtx.goal
  );
}

// The last play of the half: throwing it away leaves no next snap, and
// neither does any read short of a score, so no throw can be faulted for
// running the clock out.
function finalPlay(clockCtx, infos = []) {
  if (!clockAssessment(clockCtx.series, { kind: "away", playTime: PLAY_TIME.pass }, clockCtx.goal).noNextSnap) return false;
  return infos.every((info) => info.noNextSnap || info.playsNeeded === 0);
}

// Whether throwing it away here gives the ball or the game away.
export function noThrowaway(state) {
  const c = state && state.clockCtx;
  if (!c || !c.series) return false;
  const mode = clockRegime(c.series, c.goal).mode;
  return mode === "run-out" || (mode === "hurry" && finalPlay(c));
}

function reliableIcer(rd, info) {
  return !!(info && info.icesGame && (1 - (rd.comp ?? 0)) < RUN_OUT_HIGH_STOP);
}

function runOutScore(rd, info) {
  const iceBonus = reliableIcer(rd, info) ? 0.35 * (rd.conv ?? rd.comp ?? 0) : 0;
  return rd.value + iceBonus - RUN_OUT_STOP_WEIGHT * info.stopOdds;
}

function routeWord(state, rd) {
  const p = state.byId && state.byId[rd.id];
  const name = (ROUTES[rd.route] ? ROUTES[rd.route].name : p && p.route ? p.route.name : "route").toLowerCase();
  return name === "corner" ? "corner route" : name;
}

// Wrap `baseView` (from read-ladder.js keyView) with clock-aware read tags
// when `state.clockCtx` is active. Returns `baseView` unchanged for Daily /
// normal clock spots.
export function clockKeyView(state, an, baseView) {
  const clockCtx = state && state.clockCtx;
  if (!clockCtx || !clockCtx.series || !an || !an.reads.length) return baseView;
  const regime = clockRegime(clockCtx.series, clockCtx.goal);
  if (regime.mode === "normal") return baseView;

  const infoMap = new Map();
  for (const rd of an.reads) infoMap.set(rd, readClockInfo(state, rd, clockCtx));
  const faultMap = new Map();

  if (regime.mode === "hurry" && finalPlay(clockCtx, [...infoMap.values()])) {
    // Only a score helps now: a read that gets there, else the deepest
    // credible shot.
    const credible = an.reads.filter((rd) => rd.int < SOUND_INT && caughtEnough(rd));
    const scores = (rd) => !infoMap.get(rd).noNextSnap;
    const scorers = credible.filter(scores).sort((a, b) => b.value - a.value);
    const deepest = [...credible].sort((a, b) => (b.air ?? 0) - (a.air ?? 0))[0];
    const kept = baseView.answers.filter(scores);
    const answers = kept.length ? kept : scorers.length ? [scorers[0]] : deepest ? [deepest] : [];
    const lead = answers[0] || baseView.lead;
    const tag = (rd) => {
      if (answers.includes(rd)) return "B";
      if (baseView.tag(rd) === "T") return "T";
      if (!answers.length || !credible.includes(rd)) return "C";
      return scores(rd) || (!scores(lead) && rd.value >= SOUND_SHARE * lead.value) ? "A" : "C";
    };
    return {
      answers,
      lead,
      isAnswer: (rd) => !!rd && answers.includes(rd),
      tag,
      top: answers.reduce((m, rd) => (!m || readWorth(state, rd).value > readWorth(state, m).value ? rd : m), null) || lead,
      last: answers.reduce((m, rd) => (!m || rd.idealT > m.idealT ? rd : m), null) || lead,
      credited: (rd) => tag(rd) === "B" || tag(rd) === "A",
      clockMode: regime.mode,
      clockInfo: (rd) => infoMap.get(rd) || null,
      clockFault: () => null,
      // With no credible read nothing is an answer: the card shows the best
      // of what was left and the ceiling is 0.
      clockNoAnswer: !answers.length,
      clockFinal: true,
    };
  }

  if (regime.mode === "hurry") {
    const legal = an.reads.filter((rd) => {
      const info = infoMap.get(rd);
      return info.fits && !info.noNextSnap;
    });
    const soundLegal = legal.filter((rd) => rd.int < SOUND_INT && caughtEnough(rd));

    for (const rd of an.reads) {
      const info = infoMap.get(rd);
      if (info.noNextSnap) {
        faultMap.set(rd, "killsClock");
      } else if (!info.fits) {
        const comparableLegal = soundLegal.some((alt) => alt !== rd && alt.value >= SOUND_SHARE * rd.value);
        if (comparableLegal) faultMap.set(rd, "behindClock");
      }
    }

    if (!faultMap.size) {
      return {
        ...baseView,
        clockMode: regime.mode,
        clockInfo: (rd) => infoMap.get(rd) || null,
        clockFault: () => null,
        clockNoAnswer: false,
      };
    }

    const eligible = an.reads.filter((rd) => !faultMap.has(rd));
    const soundEligible = eligible.filter((rd) => rd.int < SOUND_INT && caughtEnough(rd)).sort((a, b) => b.value - a.value);
    let answers = baseView.answers.filter((rd) => !faultMap.has(rd));
    let clockNoAnswer = false;
    if (!answers.length) {
      const promoted = soundEligible.find((rd) => rd.value >= ANSWER_WORTH);
      if (promoted) answers = [promoted];
      else clockNoAnswer = true;
    }
    const lead = answers[0] || soundEligible[0] || eligible[0] || baseView.lead;
    const isAnswer = (rd) => !!rd && answers.includes(rd);
    const tag = (rd) => {
      if (faultMap.has(rd)) return baseView.tag(rd) === "T" ? "T" : "C";
      if (answers.includes(rd)) return "B";
      // The best of what was left is graded as that (0 at most), as on any
      // key with no answer.
      if (clockNoAnswer) return rd === lead && soundEligible.includes(rd) ? "B" : "C";
      if (baseView.tag(rd) === "T") return "T";
      return rd.value >= SOUND_SHARE * lead.value && rd.int < SOUND_INT && caughtEnough(rd) ? "A" : "C";
    };
    const top = answers.reduce((m, rd) => (!m || readWorth(state, rd).value > readWorth(state, m).value ? rd : m), null) || lead;
    const last = answers.reduce((m, rd) => (!m || rd.idealT > m.idealT ? rd : m), null) || lead;
    return {
      answers,
      lead,
      isAnswer: clockNoAnswer ? (rd) => !!rd && rd === lead && soundEligible.includes(rd) : isAnswer,
      tag,
      top,
      last,
      credited: (rd) => tag(rd) === "B" || tag(rd) === "A",
      clockMode: regime.mode,
      clockInfo: (rd) => infoMap.get(rd) || null,
      clockFault: (rd) => faultMap.get(rd) || null,
      clockNoAnswer,
    };
  }

  // Run-out regime: weigh each read's worth by its odds of stopping the clock.
  const scoreMap = new Map();
  for (const rd of an.reads) scoreMap.set(rd, runOutScore(rd, infoMap.get(rd)));
  const sound = an.reads.filter((rd) => rd.int < SOUND_INT && caughtEnough(rd));
  const bestInBounds = sound
    .filter((rd) => {
      const info = infoMap.get(rd);
      return reliableIcer(rd, info) || info.stopOdds < RUN_OUT_HIGH_STOP;
    })
    .sort((a, b) => scoreMap.get(b) - scoreMap.get(a))[0] || null;

  for (const rd of an.reads) {
    const info = infoMap.get(rd);
    if (!reliableIcer(rd, info) && info.stopOdds >= RUN_OUT_HIGH_STOP && (bestInBounds || info.canKneelNow)) {
      faultMap.set(rd, "stopsClock");
    }
  }

  const ranked = [...sound].sort((a, b) => scoreMap.get(b) - scoreMap.get(a));
  const lead = bestInBounds || ranked[0] || baseView.lead;
  const answers = lead && !faultMap.has(lead) && lead.int < SOUND_INT && caughtEnough(lead) ? [lead] : [];
  const leadScore = scoreMap.get(lead) ?? 0;
  const isAnswer = (rd) => !!rd && answers.includes(rd);
  const tag = (rd) => {
    if (faultMap.has(rd)) return baseView.tag(rd) === "T" ? "T" : "C";
    if (answers.includes(rd)) return "B";
    if (baseView.tag(rd) === "T") return "T";
    const s = scoreMap.get(rd) ?? -1;
    return s >= SOUND_SHARE * Math.max(leadScore, 0.25) && rd.int < SOUND_INT && caughtEnough(rd) ? "A" : "C";
  };
  const top = answers[0] || lead;
  const last = answers[0] || lead;
  return {
    answers,
    lead,
    isAnswer,
    tag,
    top,
    last,
    credited: (rd) => tag(rd) === "B" || tag(rd) === "A",
    clockMode: regime.mode,
    clockInfo: (rd) => infoMap.get(rd) || null,
    clockFault: (rd) => faultMap.get(rd) || null,
    clockNoAnswer: false,
  };
}

function answerHint(state, view) {
  if (!view || !view.answers || !view.answers.length) return null;
  const a = view.answers[0];
  const p = state.byId && state.byId[a.id];
  return p ? `${p.label} on the ${routeWord(state, a)}` : null;
}

// Adjust a finished play's grade on the exact same -2..+2 half-point ladder
// when `state.clockCtx` makes the decision clock-wrong (or rescues a smart
// clock-saving throwaway). Never inspects whether the throw was caught.
export function applyClockDecision(state, play, ctx, out) {
  const clockCtx = state && state.clockCtx;
  if (!clockCtx || !clockCtx.series || play.value === null) return play;
  const series = clockCtx.series;
  const regime = clockRegime(series, clockCtx.goal);
  if (regime.mode === "normal") return play;

  const view = ctx.view;
  const hint = answerHint(state, view);
  const noTimeouts = (series.timeouts ?? 0) === 0;
  const lastPlay = regime.mode === "hurry" && (view && view.clockMode ? !!view.clockFinal : finalPlay(clockCtx));

  if (ctx.kind === "delay") {
    const inTwoMin = (series.quarter === 2 || series.quarter === 4) && (series.twoMinute || series.clock <= 120);
    if (regime.mode === "hurry" && inTwoMin && series.running && noTimeouts && series.clock <= 10) {
      return out(-1, "Delay of game triggered a 10-second runoff that ended it.");
    }
    return play;
  }

  if (ctx.kind === "sack") {
    if (regime.mode === "hurry" && play.value < 0) {
      const info = clockAssessment(series, { gain: -7, playTime: PLAY_TIME.sack, oob: false, kind: "sack" }, clockCtx.goal);
      if (info.noNextSnap) {
        const why = noTimeouts
          ? `${play.why} Taking the sack with no timeouts left no time for another snap.`
          : `${play.why} Taking the sack ran the clock out with no time for another snap.`;
        return out(Math.min(play.value, -1), why);
      }
    }
    return play;
  }

  if (ctx.kind === "away") {
    const fourthWalkoff = series.down >= 4 && series.us > series.them && series.clock <= PLAY_TIME.pass && (series.quarter === 2 || series.quarter === 4);
    if (series.down >= 4 && !fourthWalkoff) {
      return out(Math.min(play.value, -1), "Threw it away on 4th down — turns the ball over on downs. Give a receiver a chance.");
    }
    if (regime.mode === "run-out") {
      const info = clockAssessment(series, { kind: "away", playTime: PLAY_TIME.pass }, clockCtx.goal);
      if (info.canKneelNow) {
        return out(-1, "Threw it away when victory formation kneels iced the game. Stopping the clock keeps them alive.");
      }
      if (state.throwInfo && state.throwInfo.pressure === "clean") {
        return out(Math.min(play.value, -0.5), `Threw it away with time protecting a lead: stopping the clock gives them a free stop.${hint ? ` ${hint} kept it running.` : ""}`);
      }
      return play;
    }
    if (lastPlay) {
      return out(Math.min(play.value, -1), `Threw it away on the last play with ${clockText(series.clock)} left. Give a receiver a chance.`);
    }
    if (regime.mode === "hurry" && view && view.clockNoAnswer) {
      return out(0, "No clock-legal answer: throwing it away stops the clock for the next down.");
    }
    return play;
  }

  if (ctx.kind === "throw") {
    const rd = ctx.oracleRead;
    let fault = rd && view && view.clockFault ? view.clockFault(rd) : null;
    let info = rd && view && view.clockInfo ? view.clockInfo(rd) : null;

    // Unkeyed throw (e.g., off-schedule scramble throw): evaluate target route pre-dice.
    if (!rd && state.throwInfo && state.throwInfo.targetId && !lastPlay) {
      const p = state.byId && state.byId[state.throwInfo.targetId];
      const aimY = state.ball && state.ball.aim ? state.ball.aim.y : p ? p.y : state.los;
      const proj = { id: state.throwInfo.targetId, air: Math.max(0, aimY - state.los), comp: 0.5, idealT: state.throwInfo.t ?? 2.0 };
      const whistle = thrownWhistle(state);
      if (whistle !== null) proj.span = whistle - proj.idealT;
      info = readClockInfo(state, proj, clockCtx);
      if (regime.mode === "hurry" && info.noNextSnap) fault = "killsClock";
    }

    if (fault === "killsClock") {
      const clk = clockText(series.clock);
      const alt = hint
        ? ` ${hint} keeps the clock alive.`
        : series.down >= 4
          ? " Give a receiver toward the sideline or end zone a shot — 4th down has to convert."
          : " Throw it away or toward the sideline to stop the clock.";
      const prefix =
        state.result && state.result.kind === "complete" && !state.result.td && !state.result.oob
          ? "Tackled in bounds"
          : "In bounds";
      const head = noTimeouts
        ? `${prefix} short of the goal with no timeouts and ${clk} left: no time for another snap.`
        : `${prefix} short of the goal with ${clk} left: no time for another snap.`;
      return out(Math.min(play.value, -1), `${head}${alt}`);
    }
    if (fault === "behindClock") {
      const clk = clockText(series.clock);
      const head = noTimeouts
        ? `In bounds burns clock you don't have with ${clk} left and no timeouts.`
        : `In bounds burns clock you don't have with ${clk} left.`;
      return out(Math.min(play.value, -0.5), `${head}${hint ? ` ${hint} was the clock-smart read.` : ""}`);
    }
    if (fault === "stopsClock") {
      const pctStop = Math.round((info ? info.stopOdds : 1) * 100);
      const why = info && info.oobStops
        ? `Sideline throw protecting a lead stops the clock (${pctStop}%).${hint ? ` ${hint} in bounds was the right read.` : ""}`
        : `Low-odds throw protecting a lead stops the clock ${pctStop}% of the time.${hint ? ` ${hint} in bounds was the right read.` : ""}`;
      return out(Math.min(play.value, -0.5), why);
    }

    // Grade stays on the decision; the note still tells how the play ended on
    // the clock so no snap that runs the clock out reads as a clean clock play.
    const res = state.result;
    if (res && res.kind === "complete" && !res.td) {
      const clk = clockText(series.clock);
      if (regime.mode === "hurry") {
        if (!res.oob) {
          const actualTime = playDuration(res.t ?? state.t ?? PLAY_TIME.pass, state);
          const actual = clockAssessment(
            series,
            { gain: res.yards ?? 0, td: false, oob: false, playTime: actualTime, comp: 1, kind: "pass" },
            clockCtx.goal
          );
          if (actual.noNextSnap) {
            return out(
              play.value,
              noTimeouts
                ? `${play.why} Tackled in bounds with ${clk} left and no timeouts: the clock runs out.`
                : `${play.why} Tackled in bounds with ${clk} left: the clock runs out.`
            );
          }
          if (actual.runningAfter && info && info.oobStops) {
            return out(play.value, `${play.why} Tackled in bounds: the clock keeps running with ${clk} left.`);
          }
        } else if (outOfBoundsStops(series) && play.value >= 0 && !(view && view.clockFinal)) {
          return out(play.value, `${play.why} Out of bounds stops the clock.`);
        }
      } else if (regime.mode === "run-out" && res.oob && outOfBoundsStops(series)) {
        return out(play.value, `${play.why} Forced out of bounds: the clock stops.`);
      }
    }
  }

  return play;
}
