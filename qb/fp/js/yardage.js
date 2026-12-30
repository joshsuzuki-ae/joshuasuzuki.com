import { GOAL_OPP, FIELD_WIDTH } from "../../js/sim/field.js";
import { flaggedScreen, flagDown } from "./hud/screen-cue-model.js";

// Play outcomes that never show yardage or a field gain mark.
export const NO_YARDAGE_KINDS = Object.freeze(new Set(["incomplete", "int", "delay", "penalty", "spike", "kneel"]));

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Matches engine.js endPlay (`Math.round(yards * 10) / 10`) followed by the
// post-play bar's `Math.round(r.yards)` so the live climb never jumps by a
// yard on the tick the play ends.
export function quantizeYards(raw) {
  if (!Number.isFinite(raw)) return 0;
  const n = Math.round(Math.round(raw * 10) / 10);
  return n === 0 ? 0 : n;
}

export function roundResultYards(yards) {
  if (!Number.isFinite(yards)) return 0;
  const n = Math.round(yards);
  return n === 0 ? 0 : n;
}

// ASCII + and - stay inside Barlow Condensed's U+20-7E broadcast font subset.
export function formatYards(yards) {
  const n = yards === 0 ? 0 : yards;
  return n > 0 ? `+${n}` : `${n}`;
}

export function yardsUnit(yards) {
  return Math.abs(yards) === 1 ? "YD" : "YDS";
}

// Whether the quarterback has committed to running (tucked the ball, kept on a
// read option, crossed the line of scrimmage, or been flagged as qbRunner).
// Plain dropbacks and pocket rollouts still looking to pass stay clear.
export function qbTookOff(s) {
  if (!s || s.phase !== "live" || !s.ball || s.ball.state !== "held") return false;
  return !!(s.qbRunner || s.tucked || (s.scramble && s.qb && s.qb.y >= s.los));
}

// Turf gain-mark palette per outcome tone, chosen for high contrast on green
// grass, night shadows, and snow (all lines also carry a dark #0c1016 casing).
export function gainMarkColors(tone) {
  switch (tone) {
    case "td":
      return { band: "#ffd814", line: "#ffe44d", arrow: "#ffffff" };
    case "first":
      return { band: "#ffd814", line: "#ffe44d", arrow: "#ffd814" };
    case "loss":
      return { band: "#ff4d4d", line: "#ff6660", arrow: "#ff5c57" };
    case "neutral":
      return { band: "#d8e4f2", line: "#e8f0fa", arrow: "#ffffff" };
    default:
      return { band: "#58c8ff", line: "#7cd6ff", arrow: "#ffffff" };
  }
}

function runSpotY(s, rb, endY, yards) {
  const handoffY = (s.qb && Number.isFinite(s.qb.y) ? s.qb.y : s.los - 3) - 0.2;
  if (yards === 0) {
    // run-film.js stops a 0-yard run at los - 0.5; stretch that final approach
    // onto [handoffY, los] so the counter reaches 0 cleanly without jumping.
    const pathY = s.los - 0.5;
    const span = pathY - handoffY;
    if (span > 0.25) {
      const p = clamp((rb.y - handoffY) / span, 0, 1);
      return clamp(handoffY + p * (s.los - handoffY), 0, GOAL_OPP);
    }
    return clamp(Math.min(rb.y + 0.5, s.los), 0, GOAL_OPP);
  }
  const y = handoffY <= endY ? Math.min(rb.y, endY) : Math.max(rb.y, endY);
  return clamp(y, 0, GOAL_OPP);
}

function makeMark(fromY, toY, x, tone) {
  const cols = gainMarkColors(tone);
  return {
    fromY: clamp(fromY, 0, GOAL_OPP),
    toY: clamp(toY, 0, GOAL_OPP),
    x: clamp(Number.isFinite(x) ? x : FIELD_WIDTH / 2, 2, FIELD_WIDTH - 2),
    tone,
    ...cols,
  };
}

function buildOutput({ yards, rawYards, spotY, x, los, togo, final, kind, td, firstDown, isTwoPt, twoPtGood, showMark }) {
  const goalToGo = los + togo >= GOAL_OPP;
  const isTd = !isTwoPt && !!td;
  const isFirst = !isTwoPt && !isTd && !goalToGo && !!firstDown;

  let tone = "gain";
  let tag = "GAIN";
  if (isTwoPt) {
    if (final) {
      tone = twoPtGood ? "td" : "loss";
      tag = twoPtGood ? "2-PT GOOD" : "2-PT NO GOOD";
    } else if (spotY >= GOAL_OPP) {
      tone = "td";
      tag = "2-PT GOOD";
    } else if (yards <= 0) {
      tone = "neutral";
      tag = "";
    }
  } else if (isTd) {
    tone = "td";
    tag = "TOUCHDOWN";
  } else if (isFirst) {
    tone = "first";
    tag = "1ST DOWN";
  } else if (final && kind === "sack") {
    tone = "loss";
    tag = "SACK";
  } else if (!final && yards <= 0) {
    tone = "neutral";
    tag = "";
  } else if (yards < 0) {
    tone = "loss";
    tag = "LOSS";
  } else if (yards === 0) {
    tone = "neutral";
    tag = "NO GAIN";
  }

  return {
    yards,
    rawYards,
    text: formatYards(yards),
    unit: yardsUnit(yards),
    tag,
    tone,
    final: !!final,
    td: isTd,
    firstDown: isFirst,
    los,
    spotY,
    mark: showMark ? makeMark(los, spotY, x, tone) : null,
  };
}

function finalResult(s, r, { entry, isTwoPt, isSituation, showMark }) {
  const los = s.los;
  const togo = s.togo;
  const yards = roundResultYards(r.yards);
  const spotY = clamp(los + r.yards, 0, GOAL_OPP);
  const carrier = (s.carrier && s.byId && s.byId[s.carrier]) || (r.catcher && s.byId && s.byId[r.catcher]) || null;
  const x =
    r.kind === "sack" || r.kind === "scramble"
      ? s.qb && Number.isFinite(s.qb.x)
        ? s.qb.x
        : s.ballX
      : carrier && Number.isFinite(carrier.x)
        ? carrier.x
        : s.ball && Number.isFinite(s.ball.x)
          ? s.ball.x
          : s.ballX;
  const td = !!(r.td || (isSituation && los + yards >= GOAL_OPP));
  const twoPtGood = !!(entry && entry.twoPt ? entry.twoPt.good : r.td || spotY >= GOAL_OPP);
  const gainKind = r.kind === "complete" || r.kind === "run" || r.kind === "scramble";
  const firstDown =
    gainKind &&
    !td &&
    (isSituation
      ? yards >= togo
      : entry
        ? !!entry.firstDown
        : r.yards >= togo);

  return buildOutput({
    yards,
    rawYards: r.yards,
    spotY,
    x,
    los,
    togo,
    final: true,
    kind: r.kind,
    td,
    firstDown,
    isTwoPt,
    twoPtGood,
    showMark,
  });
}

function liveCarrierResult(s, { spotY, x, kind, isTwoPt, isSituation, showMark }) {
  const los = s.los;
  const togo = s.togo;
  const clampedSpot = clamp(spotY, 0, GOAL_OPP);
  const rawYards = clampedSpot - los;
  const yards = quantizeYards(rawYards);
  const td = clampedSpot >= GOAL_OPP;
  const gainKind = kind === "complete" || kind === "run" || kind === "scramble";
  const firstDown = gainKind && !td && (isSituation ? yards >= togo : rawYards >= togo);

  return buildOutput({
    yards,
    rawYards,
    spotY: clampedSpot,
    x,
    los,
    togo,
    final: false,
    kind,
    td,
    firstDown,
    isTwoPt,
    twoPtGood: clampedSpot >= GOAL_OPP,
    showMark,
  });
}

// A screen run out under a flag: the yards count up, and none is promised.
function underFlag(yd) {
  return { ...yd, tag: "FLAG", tone: "neutral", td: false, firstDown: false, flag: true, mark: yd.mark && makeMark(yd.mark.fromY, yd.mark.toY, yd.mark.x, "neutral") };
}

// Compute the current First Person yardage HUD + 3D field gain mark state for
// live play, post-play follow-through, All-22 replay, and Teach Tape.
// Returns null whenever yardage should not be displayed (pre-snap, dropback,
// ball in flight, incompletions, interceptions, penalties, spikes, sideline).
export function yardageState(
  s,
  {
    view = null,
    entry = null,
    replay = false,
    tape = null,
    frameCount = 0,
    runFilm = null,
    sitSnap = null,
    sideline = null,
    isTwoPt = false,
    isSituation = false,
  } = {}
) {
  if (!s || sitSnap || sideline || s.phase === "presnap") return null;

  const r = (entry && entry.result) || s.result || null;
  const twoPt = !!(isTwoPt || (entry && entry.twoPt));

  // Offensive pass interference on a screen ends at the penalty's yards.
  if (flaggedScreen(r) && Number.isFinite(r.yards)) {
    const ds = view || s;
    const running = replay && tape && !(frameCount > 0 ? tape.step >= frameCount - 1 : ds.phase === "dead");
    if (running) {
      const c = ds.phase === "yac" && s.byId && s.byId[s.carrier || r.catcher];
      return c && c.side === "O" ? underFlag(liveCarrierResult(s, { spotY: c.y, x: c.x, kind: "complete", isTwoPt: twoPt, isSituation, showMark: true })) : null;
    }
    // (On a two-point try no yards are enforced.)
    if (s.phase !== "dead" || twoPt) return null;
    return { ...finalResult(s, { ...r, td: false }, { entry, isTwoPt: false, isSituation, showMark: true }), tag: "PENALTY", tone: "loss", flag: true };
  }
  if (r && (NO_YARDAGE_KINDS.has(r.kind) || r.penalty || r.spike)) return null;

  // Replay (All-22 loop replay or Teach Tape): both the big number and the 3D
  // field gain mark track the active replay timestamp and move with the slider.
  if (replay && tape) {
    if (!r) return null;
    const ds = view || s;
    const atEnd = frameCount > 0 ? tape.step >= frameCount - 1 : ds.phase === "dead";
    if (atEnd) {
      return finalResult(s, r, { entry, isTwoPt: twoPt, isSituation, showMark: true });
    }

    // A sack, like the live play, shows nothing while he looks to pass.
    if (r.kind === "sack") {
      if (!qbTookOff(ds) || !s.qb) return null;
      return liveCarrierResult(s, { spotY: s.qb.y, x: s.qb.x, kind: "sack", isTwoPt: twoPt, isSituation, showMark: true });
    }

    if (r.kind === "run") {
      const handoffT = Number.isFinite(s.handoffT) ? s.handoffT : 0;
      if (tape.t < handoffT && ds.phase === "live") return null;
      const rb = (s.carrier && s.byId && s.byId[s.carrier]) || (s.byRole && s.byRole.rb);
      if (!rb) return null;
      const endY = clamp(s.los + r.yards, 0, GOAL_OPP);
      const spotY = runSpotY(s, rb, endY, r.yards);
      return liveCarrierResult(s, { spotY, x: rb.x, kind: "run", isTwoPt: twoPt, isSituation, showMark: true });
    }

    if (r.kind === "complete") {
      if (ds.phase !== "yac") return null;
      const c = (s.carrier && s.byId && s.byId[s.carrier]) || (r.catcher && s.byId && s.byId[r.catcher]);
      if (!c || c.side !== "O") return null;
      const yd = liveCarrierResult(s, { spotY: c.y, x: c.x, kind: "complete", isTwoPt: twoPt, isSituation, showMark: true });
      return r.declined ? underFlag(yd) : yd;
    }

    if (r.kind === "scramble") {
      if (!qbTookOff(ds) || !s.qb) return null;
      return liveCarrierResult(s, { spotY: s.qb.y, x: s.qb.x, kind: "scramble", isTwoPt: twoPt, isSituation, showMark: true });
    }

    return null;
  }

  // Live called run (run-film.js sets phase = "yac" while s.result is already
  // settled with kind = "run").
  if (runFilm && r && r.kind === "run") {
    const rb = (s.carrier && s.byId && s.byId[s.carrier]) || (s.byRole && s.byRole.rb);
    if (!rb) return null;
    const endY = clamp(s.los + r.yards, 0, GOAL_OPP);
    const spotY = runSpotY(s, rb, endY, r.yards);
    return liveCarrierResult(s, { spotY, x: rb.x, kind: "run", isTwoPt: twoPt, isSituation, showMark: false });
  }

  // Dead ball (live post-play follow-through or static All-22 before replay):
  // hold at the exact final gain and draw the full field mark from LOS to end.
  // Never spoil an unplayed handoff's final gain before run-film runs.
  if (s.phase === "dead") {
    if (!r) return null;
    if (r.kind === "run" && s.run && s.runAwaitingFilm && !entry) return null;
    return finalResult(s, r, { entry, isTwoPt: twoPt, isSituation, showMark: true });
  }

  // Live after-the-catch (offense carrier only; interceptions never show yardage).
  if (s.phase === "yac") {
    if (s.catchKind === "int") return null;
    const c = s.carrier && s.byId && s.byId[s.carrier];
    if (!c || c.side !== "O") return null;
    const yd = liveCarrierResult(s, { spotY: c.y, x: c.x, kind: "complete", isTwoPt: twoPt, isSituation, showMark: false });
    return flagDown(s) ? underFlag(yd) : yd;
  }

  // Live QB takeoff (tucked to run, read-option keep, or crossed the LOS).
  if (qbTookOff(s) && s.qb) {
    return liveCarrierResult(s, { spotY: s.qb.y, x: s.qb.x, kind: "scramble", isTwoPt: twoPt, isSituation, showMark: false });
  }

  return null;
}
