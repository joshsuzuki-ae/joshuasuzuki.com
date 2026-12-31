// The guide's words for screens under the pass interference rule
// (setup.screenRules). No DOM. guide-runs shows the card; guide-grade reads
// the grade lines.
import { CONCEPTS } from "../../../js/sim/offense.js";
import { SCREEN, FOUL, SCREEN_WORDS, SHOVEL_WORDS, screenRulesOn, calledScreenMan, screenOption } from "../../../js/sim/screen-rules.js";

export const RULE_TIP = "screenrule";
// The same rule on an RPO's bubble or the shovel, taught on its own.
export const OPTION_TIP = "rporule";

// Whether the play called is a screen this rule covers. Before the snap the
// engine hasn't set the screen up, so this reads the call as it will.
export function ruledScreen(s) {
  if (!screenRulesOn(s)) return false;
  if (s.screen && s.screen.rules) return true;
  const c = s.playDef || CONCEPTS[s.concept];
  if (c && c.family !== "screen") return (!s.phase || s.phase === "presnap") && !!screenOption(s, c);
  if (!c || c.family !== "screen" || !s.reads || !s.reads.length) return false;
  const man = s.byId && s.byId[s.reads[0].id];
  return !!man && calledScreenMan(man.routeKey);
}

// The letter of the man the rule covers on an RPO, or "".
export function optionMan(s) {
  const o = s.screen && s.screen.rules ? s.screen.rules : screenOption(s, s.playDef || CONCEPTS[s.concept]);
  const man = o && s.byId && s.byId[o.id];
  return man && man.label ? String(man.label) : "";
}

const yards = (n) => (n === 1 ? "a yard" : `${n} yards`);
const TITLE = "Throw it on time";
const FOULS = "Past the line, downfield blocks risk a flag.";
const GREY = "Just past it is a grey area.";

// [id, holds(kind), words] in the shape guide-runs' own cards use.
export const RULE_CARDS = [
  ["rule-bubble", (k) => k === "bubble", { text: `Get it out fast. ${FOULS}`, how: "him fast" }],
  ["rule-end", (k) => k === "end", { text: `Throw as he slips out. ${FOULS}`, how: "him" }],
  ["rule-back", (k) => k === "back", { text: `Rushers come free on purpose. ${FOULS}`, how: "him" }],
];

// The rule's own card on an RPO, which names the throw it covers and, where
// there are other throws, the man it goes to.
const optionCard = (eyebrow, what, title, how) => ({
  eyebrow,
  title,
  text: `A ${what} caught past the line with receivers blocking downfield risks a flag.`,
  lead: `${what[0].toUpperCase()}${what.slice(1)}s past the line risk a flag, with a grey area.`,
  how,
});
// [id, holds(kind, who), words(who)]
export const OPTION_CARDS = [
  ["rule-rpo-named", (k, who) => k === "rpo" && !!who, (who) => optionCard("RPO bubble", "bubble", `Throw ${who}'s bubble on time`, `${who} at once`)],
  ["rule-rpo", (k, who) => k === "rpo" && !who, () => optionCard("RPO bubble", "bubble", "Throw the bubble on time", "him at once")],
  ["rule-shovel", (k) => k === "shovel", () => optionCard("Shovel rule", "shovel", "Throw the shovel on time", "him at once")],
];

// The same rule on a player's first RPO, carried by that play's own card.
export const FIRST_RPO_CARDS = [
  ["first-rpo-named", (k, who) => k === "rpo" && !!who, (who) => `Late bubbles to ${who} risk a flag, with a grey area.`],
  ["first-rpo", (k, who) => k === "rpo" && !who, () => "Late bubbles risk a flag, with a grey area."],
  ["first-shovel", (k) => k === "shovel", () => "Late shovels risk a flag, with a grey area."],
];
export function firstRpoRule(kind, who = "") {
  const card = FIRST_RPO_CARDS.find(([, holds]) => holds(kind, who));
  return card ? card[2](who) : "";
}

// The words for a first screen, or for the rule alone (`alone`).
export function ruleAbout(kind, alone = false, who = "") {
  const base = { eyebrow: alone ? "Screen rule" : "Screen pass", icon: "flag", title: TITLE, aside: GREY, lead: "Catching it past the line risks a flag, with a grey area." };
  const option = OPTION_CARDS.find(([, holds]) => holds(kind, who));
  if (option) return { ...base, ...option[2](who) };
  if (alone) return { ...base, text: `Caught past the line with receivers blocking over ${yards(SCREEN.legalContact)} downfield, it risks a flag.`, how: "him" };
  const [, , w] = RULE_CARDS.find(([, holds]) => holds(kind)) || RULE_CARDS[2];
  return { ...base, ...w };
}

const flagged = (f) => f.kind === "penalty" && f.foul === FOUL;
const clear = (f) => f.why.startsWith(SCREEN_WORDS.whyClear) || f.why.startsWith(SHOVEL_WORDS.whyClear);
const ruled = (f) => f.v < 0 && (clear(f) || f.why.startsWith(SCREEN_WORDS.whyGrey) || f.why.startsWith(SHOVEL_WORDS.whyGrey));

// What the rule did to a grade. One predicate each.
export const RULE_LINES = [
  ["screen-flag", (f) => ruled(f) && flagged(f), "That throw drew a flag. Throw screens on time."],
  ["screen-declined", (f) => ruled(f) && !flagged(f) && f.declined, "The flag was declined, but that risky throw still costs you."],
  ["screen-clear", (f) => ruled(f) && !flagged(f) && !f.declined && clear(f), "On a screen, throwing past the line with blockers out costs you."],
  ["screen-grey", (f) => ruled(f) && !flagged(f) && !f.declined && !clear(f), "Risking a flag on a screen costs you, flag or no flag."],
];
// The same lines for the shovel option, by the id of the line each replaces.
export const SHOVEL_LINES = {
  "screen-flag": "That throw drew a flag. Flip the shovel on time.",
  "screen-clear": "A shovel past the line with a receiver blocking costs you.",
  "screen-grey": "Risking a flag on the shovel costs you, flag or no flag.",
};
// And for an RPO's bubble, where nobody blocks before the throw.
export const OPTION_LINES = {
  "screen-clear": "A screen past the line with a receiver blocking costs you.",
};
export function ruleLine(f) {
  const hit = RULE_LINES.find(([, holds]) => holds(f)) || null;
  if (!hit) return null;
  const shovel = f.why.startsWith(SHOVEL_WORDS.whyClear) || f.why.startsWith(SHOVEL_WORDS.whyGrey);
  const own = shovel ? SHOVEL_LINES[hit[0]] : f.c && f.c.screen && f.c.screen.option ? OPTION_LINES[hit[0]] : null;
  return own ? [hit[0], hit[1], own] : hit;
}
