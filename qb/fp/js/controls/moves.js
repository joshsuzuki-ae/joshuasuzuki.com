// Presses for the quarterback's feet that come a moment early, the movement
// keys inside the scramble choice, and movement turned to the view.
import { pocketMoves } from "../pocket.js";
import { cos, sin } from "../../../js/sim/math.js";
import { clockShift, inStruggle } from "../../../js/app/play-moment.js";

export const EARLY = 0.9; // seconds of play a press waits for his feet to be free
export const EARLY_AWAY = 1.2; // and a throwaway for the longest fake
export const KEEP_FROM = 0.25; // the engine takes a keep from here on
// On the measured clock a press waits as much longer as his feet come free
// later, and a throwaway this much past the fake.
export const BUFFER = { away: 0.2, feet: 0.6 };

// The first moment the engine takes a throwaway (engine.js throwAway).
export function awayFrom(s) {
  const d = s.drop || {};
  return Math.max(d.fake || 0, d.rpo && !d.run ? 0.3 : 0, s.clock ? Math.max(0.42, s.clock.snap || 0) : Math.min(0.42, (d.setTime || 0.5) * 0.55));
}

// Whether his feet will be free to leave the pocket later in this drop.
export function feetSoon(s) {
  if (!s || s.phase !== "live" || !s.ball || s.ball.state !== "held" || !s.setup || !s.setup.scramble || !s.drop) return false;
  if (s.qbRunner || s.tucked || s.drop.option || s.drop.run || s.throwQueue || inStruggle(s)) return false;
  // (Before an RPO's mesh a throw, or steering held through it, keeps the ball.)
  if (s.drop.rpo && !s.qbPulled && s.t < s.drop.mesh) return false;
  const can = pocketMoves(s);
  return !can.climb && !can.escape && !can.run;
}

// When his feet come free, as far as the drop says.
export function feetAt(s) {
  return ((s.drop && s.drop.setTime) || 0) * 0.6;
}

// A press kept for the first moment it can be taken: "scramble", "run",
// "keep" or "away".
export function keepEarly(kind, s) {
  if (!s || s.phase !== "live" || !s.ball || s.ball.state !== "held" || inStruggle(s)) return null;
  if (kind === "keep") return s.drop && s.drop.option && !s.qbPulled && s.t < KEEP_FROM ? { kind, of: s, until: KEEP_FROM + 0.2 } : null;
  if (kind === "away") {
    if (s.throwQueue || s.noPass || s.qbRunner || s.qb.y > s.los + 0.3) return null;
    const from = awayFrom(s);
    if (s.t >= from && !s.blind) return null;
    return from - s.t <= (s.clock ? Math.max(EARLY_AWAY, from + BUFFER.away) : EARLY_AWAY) ? { kind, of: s, until: Math.max(from, s.t) + 0.5 } : null;
  }
  if (!feetSoon(s)) return null;
  const from = feetAt(s);
  return from - s.t <= EARLY + BUFFER.feet * clockShift(s) ? { kind, of: s, until: Math.max(from, s.t) + 0.6 } : null;
}

// "wait", "go" or "drop" for a kept press.
export function earlyNow(e, s) {
  if (!e || e.of !== s || s.phase !== "live" || s.ball.state !== "held" || s.t > e.until || inStruggle(s)) return "drop";
  if (e.kind === "keep") return s.qbPulled ? "drop" : s.t >= KEEP_FROM ? "go" : "wait";
  if (s.throwQueue) return "drop";
  if (e.kind === "away") return s.blind ? "wait" : "go";
  const can = pocketMoves(s);
  return can.climb || can.escape || can.run ? "go" : "wait";
}

// The move a movement key picks inside the scramble choice. Back is no pick:
// it closes the choice and moves him, as every key once did.
export function choiceMove(dir, can) {
  if (dir === "up") return can.climb ? "climb" : null;
  if (dir === "left" || dir === "right") return can.escape ? dir : null;
  return null;
}

// A movement vector turned so that forward is where he looks (`yaw` off
// downfield, positive to the left). Rounded, so a steady look sends it once.
export function turnMove(v, yaw) {
  if ((!v.x && !v.y) || !yaw) return v;
  const a = Math.round(yaw / 0.05) * 0.05;
  const c = cos(a);
  const n = sin(a);
  const out = { x: v.x * c - v.y * n, y: v.x * n + v.y * c };
  if (v.pace !== undefined) out.pace = v.pace;
  return out;
}

// Why a key at the line did nothing, or "".
export function lineRefusal(kind, s) {
  if (!s) return "";
  if (kind === "kill") return s.killed ? "Already killed to the second play." : s.headsetCut ? "The radio is off: no kill call now." : "";
  if (kind === "audible") return s.audibled ? "One audible a snap." : "";
  if (kind === "slideLeft") return s.slide < 0 ? "Already sliding Lion ◀." : "";
  if (kind === "slideRight") return s.slide > 0 ? "Already sliding Ram ▶." : "";
  if (kind === "maxProtect") return s.offense.some((p) => p.pos === "RB" || p.pos === "TE" || p.pos === "FB") ? "" : "No back or tight end to keep in.";
  return "";
}

// Why a throw key did nothing, or "".
export function throwRefusal(kind, s, key = "") {
  if (!s || s.phase !== "live" || s.throwQueue || inStruggle(s)) return "";
  if (kind === "give") {
    if (!s.drop || s.ball.state !== "held" || s.drop.run) return "";
    if (s.drop.option && s.optionKeep) return "You kept the ball.";
    if (s.drop.rpo || s.drop.option) return s.t >= s.drop.mesh + 0.1 ? "Too late to hand off." : "";
    return "No handoff on this play.";
  }
  if (s.noPass || s.qbRunner || s.ball.state !== "held") return "";
  if (kind === "read") return `No receiver ${key} on this play.`;
  if (kind === "check") return "No checkdown on this play.";
  if (kind === "label") return `${key} isn't running a route.`;
  return "";
}
