// What a banner and the yardage readout say.
import { clean } from "./live-text.js";
import { FLAG_BANNER, flaggedScreen, isFlagBanner, flagBanner, flagDetail } from "./screen-cue-model.js";

const B = (kind, tone, title, detail = "") => ({ kind, tone, title, detail });

const BANNERS = {
  touchdown: ["td", "score", "Touchdown"],
  dime: ["dime", "score", "Dime"],
  picked: ["int", "bad", "Intercepted"],
  sack: ["sack", "bad", "Sacked"],
  "strip sack": ["sack", "bad", "Strip sack"],
  "first down": ["first", "good", "First down"],
  "delay of game": ["delay", "warn", "Delay of game"],
  "2:00 warning": ["warning", "info", "Two-minute warning"],
  "2-pt good!": ["two", "good", "Two-point good"],
  "2-pt failed": ["two", "bad", "Two-point no good"],
  "pat good": ["pat", "good", "Extra point good"],
  "pat missed": ["pat", "bad", "Extra point missed"],
  "onside recovered!": ["onside", "good", "Onside recovered"],
  "onside failed": ["onside", "bad", "Onside failed"],
  safety: ["safety", "bad", "Safety"],
  "turnover on downs": ["downs", "bad", "Turnover on downs"],
  "your ball": ["ball", "good", "Your ball"],
  "opponent scored": ["opp", "bad", "Opponent scored"],
  "second half": ["half", "info", "Second half"],
};

export function bannerOf(raw, tone = "") {
  const text = clean(raw);
  const fg = /^(\d+)-yd FG (GOOD!|Missed)$/i.exec(text);
  if (fg) return /good/i.test(fg[2]) ? B("fg", "good", "Field goal good", `${fg[1]} yds`) : B("fg", "bad", "Field goal missed", `${fg[1]} yds`);
  if (isFlagBanner(text)) return flagBanner();
  const known = BANNERS[text.toLowerCase()];
  if (known) return B(known[0], known[1], known[2]);
  return B("other", tone === "bad" ? "bad" : tone === "good" ? "good" : "info", text);
}

// The banner a finished play earns before its grade is in, or null.
export function earlyBanner(s, { twoPt = false } = {}) {
  const r = s && s.result;
  if (!r || twoPt) return null;
  if (r.td && r.kind !== "int") return "Touchdown";
  if (r.kind === "int") return "Picked";
  if (flaggedScreen(r)) return FLAG_BANNER;
  return null;
}

export const BANNER_MIN = 0.7; // seconds; anything shorter only flashes

// How long after the play ends the cut to the result waits so that banner
// can be read. Space still cuts at once.
export function bannerHold(text, replayAt) {
  return Math.max(replayAt, text === "Touchdown" ? 1.6 : 1.25);
}

// A dime is known only once the grade is in, `at` seconds after the play
// ended. The cut waits long enough to read it.
export const DIME_HOLD = 0.9;
export function dimeHold(replayAt, at) {
  return Math.max(replayAt, at + DIME_HOLD);
}

// What becomes of a play's banner with `left` seconds before the cut to the
// result: "show" or "skip".
export function bannerPlan(b, left) {
  if (b.kind === "first") return "skip"; // the yardage readout says it already
  return left >= BANNER_MIN ? "show" : "skip";
}

// A few facts under the big word.
export function bannerDetail(b, s) {
  const r = s && s.result;
  if (!r) return "";
  const who = (id) => (id && s.byId && s.byId[id] ? s.byId[id].label : "");
  const n = Math.round(r.yards || 0);
  const yds = n > 0 ? `${n} ${n === 1 ? "yd" : "yds"}` : "";
  if (b.kind === "td" || b.kind === "dime") {
    const man = r.kind === "scramble" ? "QB" : r.kind === "run" ? who(s.carrier) || "Run" : who(r.catcher || (s.throwInfo && s.throwInfo.targetId));
    return [man, yds].filter(Boolean).join(" · ");
  }
  if (b.kind === "int") {
    if (r.pick6) return "Returned for a touchdown";
    const man = who(s.throwInfo && s.throwInfo.targetId);
    return man ? `Intended for ${man}` : "";
  }
  if (b.kind === "flag") return flagDetail(r) || b.detail;
  if (b.kind === "two" && flaggedScreen(r)) return "Flag: pass interference";
  return b.detail;
}

// The line under the yardage. While the ball is moving it counts down to the
// line to gain; once the play is over it says what happened.
export function yardTag(yd, need) {
  if (!yd) return "";
  if (yd.final) return yd.tag || "";
  if (yd.tag && yd.tag !== "GAIN") return yd.tag;
  if (!Number.isFinite(need) || !Number.isFinite(yd.yards)) return yd.tag || "";
  const left = Math.ceil(need - 0.05) - yd.yards;
  // The counter has rounded up to the line; the ball is still short of it.
  return left > 0 ? `${left} to go` : "Inches";
}
