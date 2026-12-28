import { CENTER_X, GOAL_OPP } from "../../qb/js/sim/field.js";
import { createRng } from "../../qb/js/sim/rng.js";
import {
  QUARTER,
  PLAY_CLOCK,
  TEMPO_CLOCK,
  SPIKE_SET_TIME,
  KICK_SET_TIME,
  PLAY_TIME,
  MAX_FG_DIST,
  clockText,
  spotText,
  downText,
  gainOf,
  situationOf,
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
  fieldGoal as simFieldGoal,
  kickFieldGoal,
  punt,
} from "../../qb/js/sim/series.js";
import {
  SITUATIONS,
  getSituation,
  listSituations,
  startSituation,
  shouldDefenseCallTimeout,
  maybeDefenseTimeout,
  availableClockActions,
  advancePossession,
  evaluateSituation,
  endQuarterOf,
} from "../../qb/js/sim/situations.js";
import { resolveTheme, teamByCode, situationRoad, situationNeutralSite } from "../../qb/js/render/teams.js";

// HC1 Situations mode: head-coach wrapper around the shared NFL clock and
// multi-possession situation rules in qb/js/sim/series.js & situations.js.
// Zero duplicated timing constants or drive rules.

export {
  SITUATIONS,
  getSituation,
  listSituations,
  MAX_FG_DIST,
  SPIKE_SET_TIME,
  KICK_SET_TIME,
  PLAY_TIME,
  clockText,
  spotText,
  downText,
  canFieldGoal,
  canKneelOut,
  endQuarterOf,
};

export function createHcSituation(situationOrId, bookId, { rerun = 0 } = {}) {
  const rawSit = typeof situationOrId === "string" ? getSituation(situationOrId) : situationOrId;
  if (!rawSit) return null;
  // In HC1 every post-TD Try decision belongs to the head coach (1 PAT or 2-pt try).
  const sit = { ...rawSit, goal: { ...(rawSit.goal || {}), tryChoice: true } };
  const seedKey = `hc1:sit:${sit.id}:${bookId}${rerun ? `#${rerun}` : ""}`;
  const dice = createRng(seedKey);
  const sitGame = startSituation(sit);
  const road = situationRoad(sit);
  const neutralSite = situationNeutralSite(sit);
  const theme = resolveTheme({
    team: sit.offense,
    opponent: sit.defense,
    playbook: bookId,
    seedKey,
    road,
  });
  return {
    id: sit.id,
    bookId,
    seedKey,
    dice,
    situation: sitGame.situation,
    sitGame,
    theme,
    road,
    neutralSite,
    pendingTwoPt: false,
    recap: null,
    lastDefTimeout: false,
  };
}

export function activeSeries(hcSit) {
  return hcSit && hcSit.sitGame ? hcSit.sitGame.series : null;
}

export function shortSituationTitle(sit) {
  if (!sit || !sit.title) return "";
  const parts = sit.title.split(/\s+[—–]\s+/);
  let s = parts.length > 1 ? parts.slice(1).join(" — ") : sit.title;
  s = s
    .replace(/\bField Goal Drive\b/g, "FG Drive")
    .replace(/\bField Goal\b/g, "FG")
    .replace(/\bEntering the Fourth Quarter\b/g, "Q4")
    .replace(/\bEntering Fourth Quarter\b/g, "Q4")
    .replace(/\bTwo-Point Conversion\b/g, "2-Pt")
    .replace(/\bDefensive Timeouts\b/g, "Def. TOs")
    .replace(/\bNo-Timeout\b/g, "0-TO");
  return s.trim();
}

// Situation snapshot handed to HC1's play sheet, snap builder, and defense AI.
// During an untimed 2-point Try, spots the offense at 1st & Goal from OPP 2.
export function snapSituationOf(hcSit) {
  const s = activeSeries(hcSit);
  if (!s) return null;
  const sit = hcSit.situation;
  if (hcSit.pendingTwoPt) {
    return {
      down: 1,
      togo: 2,
      los: GOAL_OPP - 2,
      ballX: CENTER_X,
      quarter: s.quarter,
      clock: s.clock,
      margin: s.us - s.them,
      timeouts: s.timeouts,
      oppTimeouts: s.oppTimeouts,
      playClock: PLAY_CLOCK.admin,
      running: false,
      isTwoPt: true,
      situationMode: true,
      need: sit ? sit.need : null,
      category: sit ? sit.category : null,
    };
  }
  return {
    ...situationOf(s),
    situationMode: true,
    need: sit ? sit.need : null,
    category: sit ? sit.category : null,
  };
}

// Read-only preview of what a discrete running-clock runoff of `seconds` will
// trigger (2-minute warning, quarter end, or half/game expiry).
export function runoffPreview(series, seconds) {
  if (!series || series.over || series.pendingTry) return null;
  const running = (series.running || series.clockStart === "ready") && !series.untimedDown;
  if (!running || !seconds || seconds <= 0) return null;
  const before = series.clock;
  const after = before - seconds;
  if (after <= 0 && (series.quarter === 1 || series.quarter === 3)) {
    return { seconds: Math.ceil(before), hitsTwoMin: false, hitsQuarter: true, expires: false };
  }
  if (!series.twoMinute && (series.quarter === 2 || series.quarter === 4) && before > 120 && after <= 120) {
    return { seconds: Math.ceil(before - 120), hitsTwoMin: true, hitsQuarter: false, expires: false };
  }
  if (after <= 0 && (series.quarter === 2 || series.quarter === 4)) {
    return { seconds: Math.ceil(before), hitsTwoMin: false, hitsQuarter: false, expires: true };
  }
  return { seconds: Math.round(seconds), hitsTwoMin: false, hitsQuarter: false, expires: false };
}

// All legal head-coach clock, special-teams, Try, and onside actions right now.
export function hcSituationActions(hcSit, tempo = "normal") {
  const s = activeSeries(hcSit);
  if (!s) return null;
  const sit = hcSit.situation;
  const base = availableClockActions(s, sit);
  const twoPt = !!hcSit.pendingTwoPt;
  const live = !s.over && !s.pendingTry && !twoPt;
  const fgInfo = simFieldGoal(s);
  const tempoCost = (TEMPO_CLOCK[tempo] || TEMPO_CLOCK.normal).runoff;
  const nextRunoff = live ? runoffPreview(s, tempoCost) : null;
  const spikeRunoff = live && base.spike ? runoffPreview(s, SPIKE_SET_TIME) : null;
  const kickRunoff = live ? runoffPreview(s, KICK_SET_TIME) : null;
  const mustWin = !!(sit && sit.goal && sit.goal.kind === "win");
  const kneelAllowed = live && base.kneel && (mustWin ? s.us > s.them : s.us >= s.them);
  return {
    ...base,
    live,
    twoPt,
    pendingTry: !!s.pendingTry && !twoPt,
    timeout: live && base.timeout,
    spike: live && base.spike,
    kneel: kneelAllowed,
    canKneelOut: live && base.canKneelOut,
    fg: live && base.fg,
    fgInfo: { ...fgInfo, inRange: fgInfo.dist <= MAX_FG_DIST },
    punt: live && base.punt,
    nextRunoff,
    spikeRunoff,
    kickRunoff,
    timeoutUrgent: !!(live && base.timeout && nextRunoff && nextRunoff.expires && (s.quarter === 2 || s.us <= s.them)),
    canChalkboard: live && !s.running && s.clockStart !== "ready",
  };
}

// Head coach calls Timeout (Rule 4-5-1): legal on running or stopped clock
// (at most once per dead-ball period). HC1 has no real-time play clock, so a
// timeout buys clock stoppage (when running), hurry-up personnel freedom, and
// the no-clock Chalkboard (D); on a stopped clock outside hurry-up, nothing is
// locked and spending one simply costs a timeout.
export function executeTimeout(hcSit, { hurryLocked = false } = {}) {
  const s = activeSeries(hcSit);
  if (!s || s.over || s.pendingTry || hcSit.pendingTwoPt) return { ok: false, reason: "Cannot call timeout right now." };
  if (s.timeouts <= 0) return { ok: false, reason: "No timeouts remaining." };
  if (s.deadBallTimeout.off) return { ok: false, reason: "You already called a timeout during this stoppage." };
  const wasRunning = s.running || s.clockStart === "ready";
  const ok = callTimeout(s, "off");
  if (!ok) return { ok: false, reason: "Cannot call timeout right now." };
  const note = wasRunning
    ? `Timeout called — clock stopped (${s.timeouts} left). Personnel, subs & Chalkboard (D) unlocked.`
    : hurryLocked
      ? `Timeout called — clock was already stopped (${s.timeouts} left). Hurry-up personnel, subs & Chalkboard (D) unlocked.`
      : `Timeout spent — clock was already stopped and nothing was locked (${s.timeouts} left).`;
  return { ok: true, wasRunning, remaining: s.timeouts, note };
}

// Head coach calls Spike: applies SPIKE_SET_TIME get-set runoff on running
// clock and handles pre-snap 2MW / quarter end / expiry without claiming spiked.
export function executeSpike(hcSit) {
  const s = activeSeries(hcSit);
  if (!s || s.over || s.pendingTry || hcSit.pendingTwoPt) return { ok: false, reason: "Cannot spike right now." };
  if (!canSpike(s)) return { ok: false, reason: "The clock is already stopped — no need to spike." };
  const res = spike(s, { getSet: SPIKE_SET_TIME });
  if (!res) return { ok: false, reason: "Cannot spike right now." };
  if (res.beforeSnap) {
    if (res.kind === "twoMinute") {
      return { ok: true, beforeSnap: "twoMinute", spiked: false, over: false, note: `Two-minute warning — Q${s.quarter} 2:00, clock stopped (down preserved).` };
    }
    if (res.kind === "quarter") {
      return { ok: true, beforeSnap: "quarter", spiked: false, over: false, note: `End of Q${s.quarter - 1} — Q${s.quarter} 15:00, clock stopped (down preserved).` };
    }
    return { ok: true, beforeSnap: "expired", spiked: false, over: true, note: "Clock expired before the offense could get set to spike it!" };
  }
  const over = !!s.over;
  const note = over
    ? s.over.kind === "downs"
      ? "Spiked on fourth down — turnover on downs."
      : s.over.note
    : `Spiked it — clock stopped (${downText(s)} at ${spotText(s.los)}, Q${s.quarter} ${clockText(s.clock)}).`;
  return { ok: true, beforeSnap: null, spiked: true, over, entry: res, note };
}

// Head coach calls Kneel (Victory Formation): blocked when trailing (and when
// tied on win-only drills); milks running clock first, then kneels -1 yd and
// checks defensive timeout.
export function executeKneel(hcSit) {
  const s = activeSeries(hcSit);
  if (!s || s.over || s.pendingTry || hcSit.pendingTwoPt) return { ok: false, reason: "Cannot kneel right now." };
  if (s.us < s.them) return { ok: false, blocked: "trailing", reason: "Trailing — kneel is only available when ahead." };
  const mustWin = !!(hcSit.situation && hcSit.situation.goal && hcSit.situation.goal.kind === "win");
  if (mustWin && s.us === s.them) return { ok: false, blocked: "tied", reason: "Tied — you need points to win this situation, not a kneel." };
  if (!canKneel(s)) return { ok: false, reason: "Cannot kneel right now." };

  if ((s.running || s.clockStart === "ready") && !s.untimedDown) {
    const pre = runoff(s, "milk");
    if (pre === "twoMinute") {
      return { ok: true, beforeSnap: "twoMinute", knelt: false, over: false, defTimeout: false, note: `Two-minute warning — Q${s.quarter} 2:00, clock stopped (down preserved).` };
    }
    if (pre === "quarter") {
      return { ok: true, beforeSnap: "quarter", knelt: false, over: false, defTimeout: false, note: `End of Q${s.quarter - 1} — Q${s.quarter} 15:00, clock stopped.` };
    }
    if (pre === "expired") {
      if (s.over && s.over.kind === "clock" && s.us > s.them) s.over = { ...s.over, note: "Knelt out the clock." };
      return { ok: true, beforeSnap: "expired", knelt: false, over: true, defTimeout: false, note: s.over.note };
    }
  }

  const entry = kneel(s);
  if (!entry) return { ok: false, reason: "Cannot kneel right now." };
  if (s.over && s.over.kind === "clock" && s.us > s.them) {
    s.over = { ...s.over, note: "Knelt out the clock." };
  }
  let defTimeout = false;
  if (!s.over && !s.pendingTry && s.running) {
    defTimeout = maybeDefenseTimeout(s);
  }
  hcSit.lastDefTimeout = defTimeout;
  const over = !!s.over;
  const defCode = hcSit.situation.defense;
  let note;
  if (over) {
    note = s.over.note;
  } else if (entry.clockEvent === "twoMinute") {
    note = `Knelt (-1 yd) — Two-minute warning (Q${s.quarter} ${clockText(s.clock)}).`;
  } else if (entry.clockEvent === "quarter") {
    note = `Knelt (-1 yd) — End of quarter (Q${s.quarter} 15:00).`;
  } else if (defTimeout) {
    note = `Knelt (-1 yd) — ${defCode} called timeout (${s.oppTimeouts} left, Q${s.quarter} ${clockText(s.clock)}).`;
  } else {
    note = `Knelt (-1 yd) — ${downText(s)}, Q${s.quarter} ${clockText(s.clock)} (${s.running ? "clock running" : "clock stopped"}).`;
  }
  return { ok: true, beforeSnap: null, knelt: true, over, defTimeout, entry, note };
}

// Head coach calls Field Goal (`fg`) or Punt (`punt`). Applies KICK_SET_TIME
// substitution runoff when the clock is running so a running clock cannot be
// bypassed from the dead ball (QB1 Round 2 New Broken #1).
export function executeKick(hcSit, kind) {
  const s = activeSeries(hcSit);
  if (!s || s.over || s.pendingTry || hcSit.pendingTwoPt) return { ok: false, reason: "Cannot kick right now." };
  const isFg = kind === "fg";
  if (isFg) {
    const fg = simFieldGoal(s);
    if (!canFieldGoal(s)) return { ok: false, reason: `Out of field-goal range (${fg.dist} yd — max ${MAX_FG_DIST} yd).` };
  } else if (s.down !== 4 || s.los >= 75) {
    return { ok: false, reason: s.down !== 4 ? "Punt is only available on fourth down." : "Too close to punt from here." };
  }

  const running = (s.running || s.clockStart === "ready") && !s.untimedDown;
  const getSet = running ? KICK_SET_TIME : 0;
  if (getSet > 0) {
    const pre = runoff(s, getSet);
    if (pre === "twoMinute") {
      return { ok: true, beforeSnap: "twoMinute", kicked: false, over: false, note: `Two-minute warning — Q${s.quarter} 2:00, clock stopped (down preserved).` };
    }
    if (pre === "quarter") {
      return { ok: true, beforeSnap: "quarter", kicked: false, over: false, note: `End of Q${s.quarter - 1} — Q${s.quarter} 15:00, clock stopped.` };
    }
    if (pre === "expired") {
      return {
        ok: true,
        beforeSnap: "expired",
        kicked: false,
        over: true,
        note: isFg ? "Clock expired before the field-goal unit could get set!" : "Clock expired before the punt team could get set!",
      };
    }
  }

  if (isFg) {
    const fg = simFieldGoal(s);
    const good = kickFieldGoal(s, hcSit.dice);
    return { ok: true, beforeSnap: null, kicked: true, kind: "fg", dist: fg.dist, good, over: true, note: s.over.note };
  }
  const net = punt(s, hcSit.dice);
  return { ok: true, beforeSnap: null, kicked: true, kind: "punt", net, over: true, note: s.over.note };
}

// Apply a normal scrimmage snap in Situations mode, then let the defense call
// timeout if `shouldDefenseCallTimeout(series)` triggers.
export function applySituationPlay(hcSit, result, info = {}) {
  const s = activeSeries(hcSit);
  if (!s) return null;
  const entry = applyPlay(s, result, info);
  if (entry) {
    entry.over = s.over ? { ...s.over } : null;
    entry.after = { down: s.down, togo: s.togo, los: s.los, clock: s.clock, quarter: s.quarter, running: s.running };
  }
  let defTimeout = false;
  if (entry && !s.over && !s.pendingTry && s.running) {
    defTimeout = maybeDefenseTimeout(s);
  }
  hcSit.lastDefTimeout = defTimeout;
  return { entry, defTimeout };
}

// Post-TD Try decisions: Kick PAT (+1) or launch live untimed 2-point Try snap.
export function choosePatTry(hcSit) {
  const s = activeSeries(hcSit);
  if (!s || !s.pendingTry) return null;
  hcSit.pendingTwoPt = false;
  return applyTry(s, "pat", hcSit.dice);
}

export function beginTwoPtTry(hcSit) {
  const s = activeSeries(hcSit);
  if (!s || !s.pendingTry) return false;
  hcSit.pendingTwoPt = true;
  return true;
}

export function resolveTwoPtSnap(hcSit, snapResult) {
  const s = activeSeries(hcSit);
  if (!s || !s.pendingTry) return null;
  hcSit.pendingTwoPt = false;
  return applyTry(s, "two", hcSit.dice, snapResult);
}

// Should the coach default to highlighting Go-for-2 over PAT on the Try card?
export function prefersTwoPt(hcSit) {
  const s = activeSeries(hcSit);
  if (!s) return false;
  const margin = s.us - s.them; // margin right after the 6-pt TD
  if (margin === -2 || margin === 1) return true;
  if (s.quarter === 4 && s.clock <= 360 && (margin === -8 || margin === -5 || margin === -1)) return true;
  return false;
}

// Advance between possessions (kickoff / onside kick -> opponent possession ->
// our next offensive series or final whistle).
export function advanceSituationPossession(hcSit, { onside = false } = {}) {
  const step = advancePossession(hcSit.sitGame, hcSit.dice, { onside });
  hcSit.recap = step.kind === "final" ? null : step;
  hcSit.lastDefTimeout = false;
  return step;
}

// Final-whistle verdict + badge copy (fixes QB1 Broken #7: never shows
// "Overtime Forced" on Q2 halftime or win-only ties).
export function situationVerdict(hcSit) {
  const sit = hcSit.situation;
  const over = hcSit.sitGame.over || evaluateSituation(hcSit.sitGame);
  if (!over) return null;
  let badgeClass;
  let badgeText;
  if (over.achieved) {
    badgeClass = "good";
    badgeText = over.status === "tie" && sit.goal && sit.goal.kind === "tie_or_win" ? "Overtime Forced" : "Situation Cleared";
  } else if (sit.goal && sit.goal.kind === "score_half") {
    badgeClass = over.status === "tie" ? "warn" : "bad";
    badgeText = over.status === "tie" ? "Short of Target" : "Empty at Halftime";
  } else if (over.status === "tie") {
    badgeClass = "warn";
    badgeText = "Tied — Short of Win";
  } else {
    badgeClass = "bad";
    badgeText = "Short at the Whistle";
  }
  return { ...over, badgeClass, badgeText };
}

export function teamAbbrs(hcSit) {
  const sit = hcSit.situation;
  return {
    off: sit.offense || "OFF",
    def: sit.defense || "DEF",
    offTeam: teamByCode(sit.offense),
    defTeam: teamByCode(sit.defense),
  };
}

export { shouldDefenseCallTimeout };
