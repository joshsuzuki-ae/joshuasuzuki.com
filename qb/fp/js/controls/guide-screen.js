// The guide's words for screens under the pass interference rule
// (setup.screenRules). No DOM. guide-runs shows the card; guide-grade reads
// the grade lines.
import { CONCEPTS } from "../../../js/sim/offense.js";
import { SCREEN, FOUL, SCREEN_WORDS, screenRulesOn, isScreenRoute } from "../../../js/sim/screen-rules.js";

export const RULE_TIP = "screenrule";

// Whether the play called is a screen this rule covers. Before the snap the
// engine hasn't set the screen up, so this reads the call as it will.
export function ruledScreen(s) {
  if (!screenRulesOn(s)) return false;
  if (s.screen && s.screen.rules) return true;
  const c = s.playDef || CONCEPTS[s.concept];
  if (!c || c.family !== "screen" || !s.reads || !s.reads.length) return false;
  const man = s.byId && s.byId[s.reads[0].id];
  return !!man && isScreenRoute(man.routeKey) && !man.routeMod;
}

const yards = (n) => (n === 1 ? "a yard" : `${n} yards`);
const TITLE = "Throw before he crosses";
const FOULS = "Past the line, downfield blocks risk a flag.";
const GREY = "Just past it is a grey area.";

// [id, holds(kind), words] in the shape guide-runs' own cards use.
export const RULE_CARDS = [
  ["rule-bubble", (k) => k === "bubble", { text: `Get it out fast. ${FOULS}`, how: "him fast" }],
  ["rule-end", (k) => k === "end", { text: `Throw as he slips out. ${FOULS}`, how: "him" }],
  ["rule-back", (k) => k === "back", { text: `Rushers come free on purpose. ${FOULS}`, how: "him" }],
];

// The words for a first screen, or for the rule alone (`alone`).
export function ruleAbout(kind, alone = false) {
  const base = { eyebrow: alone ? "Screen rule" : "Screen pass", icon: "flag", title: TITLE, aside: GREY, lead: "Catching it past the line risks a flag, with a grey area." };
  if (alone) return { ...base, text: `Caught past the line with receivers blocking over ${yards(SCREEN.legalContact)} downfield, it risks a flag.`, how: "him" };
  const [, , w] = RULE_CARDS.find(([, holds]) => holds(kind)) || RULE_CARDS[2];
  return { ...base, ...w };
}

const flagged = (f) => f.kind === "penalty" && f.foul === FOUL;
const ruled = (f) => f.v < 0 && (f.why.startsWith(SCREEN_WORDS.whyClear) || f.why.startsWith(SCREEN_WORDS.whyGrey));
const clear = (f) => f.why.startsWith(SCREEN_WORDS.whyClear);

// What the rule did to a grade. One predicate each.
export const RULE_LINES = [
  ["screen-flag", (f) => ruled(f) && flagged(f), "That throw drew a flag. Get screens out behind the line."],
  ["screen-declined", (f) => ruled(f) && !flagged(f) && f.declined, "The flag was declined, but that risky throw still costs you."],
  ["screen-clear", (f) => ruled(f) && !flagged(f) && !f.declined && clear(f), "On a screen, throwing past the line with blockers out costs you."],
  ["screen-grey", (f) => ruled(f) && !flagged(f) && !f.declined && !clear(f), "Risking a flag on a screen costs you, flag or no flag."],
];
export const ruleLine = (f) => RULE_LINES.find(([, holds]) => holds(f)) || null;
