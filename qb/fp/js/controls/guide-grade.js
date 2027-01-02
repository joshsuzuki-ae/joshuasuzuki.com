// What a play's grade means, in a newcomer's words. Every line has one
// predicate over the grade the grader gave (js/sim/grading.js): its value,
// its checks and the reason it printed. The first line that holds is said;
// the last lines hold for any grade. Nothing here grades anything.

import * as bar from "../hud/result-model.js";
import { feetLine } from "./guide-free.js";
import { ruleLine } from "./guide-screen.js";

export const gradeText = (v) => `${v > 0 ? "+" : v < 0 ? "\u2212" : ""}${Math.abs(v).toFixed(1)}`;

// The game's own tiers.
export const gradeTone = (v) => (v >= 1 ? "dime" : v >= 0.5 ? "plus" : v >= 0 ? "even" : v > -1 ? "minus" : "danger");

const NAMES = { dime: "Dime", plus: "Plus play", even: "Expected", minus: "Minus play", danger: "Danger play" };

// What the result bar calls a grade of this value.
export function gradeName(v) {
  const g = typeof bar.gradeOf === "function" ? bar.gradeOf({ play: v }) : null;
  return (g && g.label) || NAMES[gradeTone(v)];
}

// The number as the result bar writes it.
export function gradeShown(v) {
  const g = typeof bar.gradeOf === "function" ? bar.gradeOf({ play: v }) : null;
  return (g && g.text) || gradeText(v).replace("\u2212", "-");
}

// The headline ties the bar's name for the grade to what it means.
const MEANS = { dime: "well above expected", plus: "above expected", even: "a fair result", minus: "below expected", danger: "well below expected" };
export function gradeHeadline(v, name = gradeName(v)) {
  return `${name}: ${MEANS[gradeTone(v)]}`;
}

// The whole scale, lowest first, as the bar names it.
export const GRADE_SCALE = Object.freeze(
  [["danger", -1.5, "-2 to -1"], ["minus", -0.5, "-0.5"], ["even", 0, "0"], ["plus", 0.5, "+0.5"], ["dime", 1.5, "+1 to +2"]].map(([tone, v, range]) => Object.freeze({ tone, name: gradeName(v), range }))
);

// What the grade measures, for beside a result bar that gives the reason.
// `said` is the bar's reason: what it already explains isn't said again.
export function gradeLesson(g, said = "") {
  const told = /graded|caught or not|got away with it|credit for/i.test(said);
  if (g.studied && !told) return "Your read and timing set it, caught or not.";
  if (g.studied) return "Sharper reads and timing score higher.";
  return "It scores your decision on each play.";
}

// In a Daily the snaps' grades make one grade for the day (dayGrade in
// js/sim/grading.js: 0 to 100, from their average).
export const DAY_LESSON = "Snaps combine into your day's grade out of 100.";

const CLOCK_FAULT = /^(Tackled in bounds|In bounds) (short of the goal|burns clock)|protecting a lead|^Threw it away (on 4th down|when victory formation|on the last play)|^Delay of game triggered|Taking the sack (with no timeouts left no time|ran the clock out)/;

function factsOf(g, result) {
  const c = g.checks || {};
  const why = String(g.why || "");
  const kind = (result && result.kind) || "";
  const label = g.label || "";
  const away = label === "Throwaway" || !!(result && result.why === "thrown away");
  const thrown = !away && (kind === "complete" || kind === "incomplete" || kind === "int");
  const v = g.play;
  const verdict = c.verdict || null;
  const good = c.decision === "right" || c.decision === "sound";
  const none = !!(g.best && g.best.none);
  // Graded from the answer key's study of this throw, whatever became of the
  // ball: a studied throw, from the pocket, not ahead of everything studied.
  const studied = thrown && !!verdict && !(verdict === "early" && /^Thrown (to \S+ )?before he was on time/.test(why));
  const moved = !!(g.best && g.best.snapMoved);
  return {
    v, why, kind, label, away, thrown, verdict, good, none, c,
    studied: studied && !moved,
    held: /^Held it/.test(why),
    capped: /worth no more than/.test(why),
    lifted: /the call at the line beat the look/.test(why),
    clock: CLOCK_FAULT.test(why),
    ceiling: g.ceiling,
    top: typeof g.ceiling === "number" && v >= g.ceiling,
    onTime: !!c.keeps && good && !none,
    sack: kind === "sack",
    ran: kind === "scramble",
    run: kind === "run",
    missed: kind === "incomplete",
    goal: !!(result && result.goal),
    foul: (result && result.why) || "",
    declined: !!(result && result.declined),
  };
}

// [id, holds(f), text]. Order matters: the narrowest reason first.
export const GRADE_LINES = [
  ["clock", (f) => f.clock && f.v < 0, "That choice worked against the clock or the situation."],
  ["delay", (f) => f.kind === "delay" && f.v < 0, "The play clock ran out before you snapped."],

  // Sacks.
  ["sack-held", (f) => f.sack && f.held && f.v < 0, "You held the ball too long and got tackled. Throw sooner."],
  ["sack-back", (f) => f.sack && /^Backed up/.test(f.why) && f.v < 0, "You backed up too far and got tackled. Step up or throw."],
  ["sack-call", (f) => f.sack && /^The call at the line/.test(f.why) && f.v < 0, "A blocking change before the snap would have stopped that."],
  ["sack-hot", (f) => f.sack && /^A rusher came free/.test(f.why) && f.v < 0, "A defender came free. A quick throw was there."],
  ["sack-free", (f) => f.sack && f.v === 0, "Getting tackled here doesn't count against you."],

  // Throwaways.
  ["away-held", (f) => f.away && f.held && f.v < 0, "You waited too long, then threw it away."],
  ["away-early", (f) => f.away && /^(Threw it away from a clean pocket|Left a clean pocket)/.test(f.why) && f.v < 0, "You threw it away when no defender was pressuring you."],
  ["away-ok", (f) => f.away && f.v === 0 && /under pressure/.test(f.why), "Throwing it away under pressure is a safe choice."],
  ["away-even", (f) => f.away && f.v === 0, "Throwing it away was a fair choice here."],

  // Running.
  ["ran-back", (f) => f.ran && /^Ran backward/.test(f.why) && f.v < 0, "Running backward with the ball costs you."],
  ["mesh-wrong", (f) => (f.ran || f.run) && /^The wrong read at the mesh/.test(f.why) && f.v < 0, "The other choice on this play was the better one."],
  ["mesh-right", (f) => (f.ran || f.run) && /^The right read/.test(f.why) && f.v >= 0, "You made the right choice on this play."],
  ["check-run", (f) => f.run && /^(Good check|Even check|Checked into|Killed into)/.test(f.why), "This grades your switch to a running play."],
  ["ran-held", (f) => f.ran && f.held && f.v < 0, "You held the ball too long before running."],
  ["ran-early", (f) => f.ran && /^Left a clean pocket/.test(f.why) && f.v < 0, "You ran too soon, with no pressure on you."],
  ["ran-plus", (f) => f.ran && /^Made a play with his legs/.test(f.why) && f.v > 0, "Your run earned a first down or a touchdown."],
  ["ran-saved", (f) => f.ran && f.v === 0 && /^(Held it|Left a clean pocket).*Made a play with his legs/.test(f.why), "Your timing was off, but the run made up for it."],
  ["ran-even", (f) => f.ran && f.v === 0, "Your run earned a neutral grade."],

  // Throws: faults.
  ["held", (f) => f.thrown && f.held && f.v < 0, "You held the ball too long before throwing."],
  ["too-early", (f) => f.thrown && /^Thrown (to \S+ )?before he was on time/.test(f.why) && f.v < 0, "You threw too early. Give your receiver more time."],
  ["too-early-even", (f) => f.thrown && /^Thrown (to \S+ )?before he was on time/.test(f.why) && f.v === 0, "You threw early. A throw that early can't earn more than 0."],
  ["early", (f) => f.thrown && /^Early( to \S+)?:/.test(f.why) && f.v < 0, "You threw a little early. Wait a moment longer."],
  ["late-closed", (f) => f.thrown && /^Late[.,]/.test(f.why) && /A defender had already closed on the back/.test(f.why) && f.v < 0, "You threw late, after a defender had closed on your back."],
  ["late-worse", (f) => f.thrown && /^Late[.,]/.test(f.why) && /was the better read/.test(f.why) && f.v < 0, "You threw late, and another receiver was the better choice."],
  ["late", (f) => f.thrown && /^Late( to \S+)?[.,:]/.test(f.why) && f.v < 0, "You threw late. Let it go a little sooner."],
  ["call-missed", (f) => f.thrown && /^Missed the call at the line/.test(f.why) && f.v < 0, "This play needed a blocking change before the snap."],
  ["risky", (f) => f.thrown && /^\d+% of these throws are picked/.test(f.why) && f.v < 0, "That pass is often intercepted. Pick a safer receiver."],
  ["worse", (f) => f.thrown && /^(\S+ was the better read|A better read was there|The wrong read)/.test(f.why) && f.v < 0, "Another receiver was the better choice."],
  ["open-other", (f) => f.thrown && /^\S+ was the open man then/.test(f.why) && f.v < 0, "Another receiver was more open."],
  ["defender", (f) => f.thrown && /: (picked|a defender got to it)\. A danger play/.test(f.why) && f.v < 0, "A defender got to that pass."],
  ["off-mark", (f) => f.thrown && /^Off the mark/.test(f.why) && f.v < 0, "That pass was off target."],
  ["shade", (f) => f.thrown && /between the beats, a shade before|shade early, (too far ahead|before your feet)/i.test(f.why) && f.v === 0, "You threw a split second early, so this grades 0."],
  ["no-answer", (f) => f.thrown && /^No good answer/.test(f.why) && f.v === 0, "No great pass was left on this play, so 0 is fair."],
  ["unstudied", (f) => f.thrown && /^The answer key studied no throw/.test(f.why) && f.v === 0, "That receiver wasn't one of this play's main options."],

  // Throws: credit.
  ["held-saved", (f) => f.thrown && f.held && f.v >= 0, "You held it too long, then made up for it."],
  ["lifted", (f) => f.thrown && f.lifted && f.v > 0, "Your change before the snap earned extra."],
  ["deep-missed", (f) => f.thrown && f.studied && f.onTime && f.missed && f.v > 0, "Good choice, good timing. You keep the credit without the catch."],
  ["deep", (f) => f.thrown && /A dime: \d+ yards in the air/.test(f.why) && f.v >= 1 && !f.capped, "A well-chosen deep pass earns a big grade."],
  ["chains-goal", (f) => f.thrown && f.goal && /Through the sticks in the air/.test(f.why) && f.v > 0 && !f.capped, "A good pass into the end zone earns extra."],
  ["chains", (f) => f.thrown && /Through the sticks in the air/.test(f.why) && f.v > 0 && !f.capped, "A good pass past the first-down line earns extra."],
  ["window", (f) => f.thrown && /Into a [\d.]+-yard window/.test(f.why) && f.v > 0 && !f.capped, "A well-chosen pass into a tight gap earns extra."],
  ["pressure", (f) => f.thrown && /With the rush on him/.test(f.why) && f.v > 0 && !f.capped, "A good pass under pressure earns extra."],
  ["best-even", (f) => f.thrown && f.studied && f.onTime && f.v === 0 && f.top, "Good choice, good timing. 0 was the top grade on this play."],
  ["good-missed", (f) => f.thrown && f.studied && f.onTime && f.missed && f.v === 0, "Good choice, good timing. The missed catch doesn't count against you."],
  ["good-even", (f) => f.thrown && f.studied && f.onTime && f.v === 0 && /(Underneath|short of the sticks): the expected play/.test(f.why), "Good choice. Short passes usually grade 0."],
  ["capped-even", (f) => f.thrown && f.capped && f.v === 0 && f.ceiling === 0, "0 was the top grade on this play."],
  ["capped", (f) => f.thrown && f.capped && f.v > 0, "A good pass, held to the top grade this play allowed."],

  // Any grade.
  ["any-plus", (f) => f.v > 0, "You did better than expected on this play."],
  ["any-even", (f) => f.v === 0, "0 is a neutral grade: no credit and no penalty."],
  ["any-minus", () => true, "This play cost you. The game's note on it says why."],
];

// What the grade is built on, said under the reason.
export const GRADE_BASIS = {
  studied: "Your choice and timing count, caught or not.",
  plain: "Grades run from \u22122 to +2. 0 is what's expected.",
};

// { id, value, text, headline, tone, line, basis, at, name, shown, studied } or null when the play has no grade.
export function explainGrade(g, result) {
  if (!g || typeof g.play !== "number" || !Number.isFinite(g.play)) return null;
  const f = factsOf(g, result);
  const rule = ruleLine(f);
  if (rule) f.studied = false;
  const [id, , line] = rule || feetLine(f) || GRADE_LINES.find(([, holds]) => holds(f));
  const said = id === "deep-missed" || id === "good-missed";
  return {
    id,
    value: f.v,
    text: gradeText(f.v),
    headline: gradeHeadline(f.v),
    tone: gradeTone(f.v),
    line,
    basis: f.studied && !said && !f.clock && !(f.c.presnap < 0) ? GRADE_BASIS.studied : GRADE_BASIS.plain,
    at: Math.max(0, Math.min(1, (f.v + 2) / 4)),
    name: gradeName(f.v),
    shown: gradeShown(f.v),
    studied: f.studied && !f.clock && !(f.c.presnap < 0),
  };
}
