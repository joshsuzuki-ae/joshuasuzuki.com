// The live cue for a screen that risks offensive pass interference, and the
// words the banner and the toasts use for it. Pure.
import { FOUL } from "../../../js/sim/screen-rules.js";

const cap = (t) => t.charAt(0).toUpperCase() + t.slice(1);
export const FLAG_BANNER = "Flag: Pass interference";
const SHORT = "Pass interference";

export const flaggedScreen = (r) => !!r && r.kind === "penalty" && (r.why === FOUL || (!!r.penalty && r.penalty.foul === FOUL));

// Whether a flag is down while the play runs out.
export function flagDown(s) {
  if (!s || s.phase === "dead" || s.phase === "presnap") return false;
  const R = s.screen && s.screen.rules;
  const call = (s.throwInfo && s.throwInfo.screen) || (R && R.call);
  return !!((R && R.flag) || (call && call.outcome === "flag"));
}

// One predicate each. `f`: { down, zone, who, past }. The engine judges where
// the throw would be caught, so the man himself may still be short of the line.
const where = (f) => (f.past ? `${f.who || "Man"} past the line` : `${f.who || "Man"} headed past the line`);
export const CUES = [
  { id: "flag", when: (f) => f.down, say: () => ({ label: "Flag", text: SHORT }) },
  { id: "clear", when: (f) => !f.down && f.zone === "clear", say: (f) => ({ label: "Flag likely", text: where(f) }) },
  { id: "grey", when: (f) => !f.down && f.zone === "grey", say: (f) => ({ label: "Flag risk", text: where(f) }) },
];

// The cue for this moment: { id, label, text } or null. `read` is the
// engine's screenCue.
export function screenCueOf(s, read) {
  if (!s || !s.screen || !s.screen.rules) return null;
  const down = flagDown(s);
  let zone = "";
  let who = "";
  let past = true;
  if (!down) {
    if (s.phase !== "live" || s.tucked || s.throwQueue || s.tackle) return null;
    const c = read(s);
    if (!c || !(c.risk > 0)) return null;
    zone = c.zone;
    const m = s.byId && s.byId[c.id];
    who = m && m.label ? String(m.label) : "";
    past = !m || !(m.y <= s.los);
  }
  const f = { down, zone, who, past };
  const hit = CUES.find((c) => c.when(f));
  return hit ? { id: hit.id, ...hit.say(f) } : null;
}

// Keeps a risk cue steady: it outlasts a brief gap in the risk and never
// steps back from likely to risk while it is up.
export const CUE_HOLD = 0.4; // seconds of play
export const OPTION_CUE_HOLD = 0.15; // on an option, whose planned blocks hold steady themselves
export function createCueHold() {
  let of = null;
  let held = null;
  let at = 0;
  return (s, read) => {
    if (s !== of) {
      of = s;
      held = null;
    }
    const now = screenCueOf(s, read);
    const open = !!s && s.phase === "live" && !s.tucked && !s.qbRunner && !s.throwQueue && !s.tackle && !!s.ball && s.ball.state === "held";
    if (now) {
      held = held && held.id === "clear" && now.id === "grey" ? { ...now, id: held.id, label: held.label } : now;
      at = s.t;
      return held;
    }
    if (held && held.id !== "flag" && open && s.t - at < (s.screen && s.screen.men ? OPTION_CUE_HOLD : CUE_HOLD)) return held;
    held = null;
    return null;
  };
}

// Before the first snaps of screen practice (screen-practice.js): how to
// try the rule on the screen called (times from screen-practice.js).
export const PRACTICE_HINTS = {
  bubbleScreen: "Throw within a second so he catches it behind the line. To see a flag, hold it about 2.5 seconds.",
  teScreen: "Throw as he slips out so he catches it behind the line. To see a flag, hold it just under 3 seconds.",
  rbScreen: "Throw as he slips out so he catches it behind the line. To see a flag, back up from the snap and hold it just over 3 seconds.",
  rpo: "Throw the bubble right away so he catches it behind the line. To see a flag, hold it about 2.5 seconds.",
  shovel: "Flip it right away so he catches it behind the line. To see a flag, hold it about 2.5 seconds.",
};
// On an RPO the bubble is one throw among several, so the hint names him.
export const bubbleHint = (who) => `Throw the bubble to ${who} right away so he catches it behind the line. To see a flag, hold it about 2.5 seconds.`;
function bubbleMan(s) {
  for (const r of s.reads || []) {
    const m = s.byId && s.byId[r.id];
    if (m && m.routeKey === "bubble" && m.label) return String(m.label);
  }
  return "";
}
export function practiceHint(s, game) {
  const p = game && game.practice;
  if (!p || !s || s.phase !== "presnap" || !s.setup || !s.setup.screenRules) return null;
  if (!(game.practiceSnaps <= (p.which === "all" ? 3 : 2))) return null;
  let text = Object.hasOwn(PRACTICE_HINTS, s.concept) ? PRACTICE_HINTS[s.concept] : "";
  if (text && s.concept === "rpo") {
    const who = bubbleMan(s);
    if (who) text = bubbleHint(who);
  }
  return text ? { id: "practice", label: "Screen practice", text } : null;
}

// ------------------------------------------------------------------ banner

export const isFlagBanner = (text) => /^(?:flag(?::\s*(?:offensive )?pass interference)?|(?:offensive )?pass interference)$/i.test(text);
export const flagBanner = () => ({ kind: "flag", tone: "warn", title: "Flag", detail: SHORT });

// Under the banner's big word.
export function flagDetail(r) {
  if (!flaggedScreen(r)) return "";
  const n = Math.round(Math.abs((r.penalty && r.penalty.yards) ?? r.yards ?? 0));
  return n > 0 ? `${SHORT} · -${n} ${n === 1 ? "yd" : "yds"}` : SHORT;
}

// ------------------------------------------------------------------ toasts

// A toast for the engine's or the drive's words about this foul, or null.
export function flagToast(text, kind = "") {
  if (kind === "flag" || /^flag down\b/i.test(text)) return { kind: "warn", icon: "flag", label: "Flag", text: SHORT, note: "", about: "flag" };
  const m = new RegExp(`^(?:flag[:,]?\\s*)?${FOUL}\\b[\\s:.,—-]*(.*)$`, "i").exec(text);
  if (!m) return null;
  const rest = m[1].replace(/[.]$/, "");
  const yds = /^(\d+) yards?(?:[,.]?\s*(.*))?$/i.exec(rest);
  const words = yds ? (yds[1] === "0" ? "No yards" : `${yds[1]} ${yds[1] === "1" ? "yard" : "yards"}`) : cap(rest) || "Flag";
  return { kind: "warn", icon: "flag", label: cap(FOUL), text: words, note: yds && yds[2] ? cap(yds[2]) : "", about: "flag" };
}
