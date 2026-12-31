// What the result slab, the lower third, the breakdown, the teach tape and
// the end-of-day lists say about a screen that risked offensive pass
// interference (sim/screen-rules.js). Pure. Every sentence is a fixed
// template with one predicate.
import { SCREEN, FOUL, SCREEN_WORDS, OPTION_WORDS, SHOVEL_WORDS, screenCap, screenFeedback } from "../../../js/sim/screen-rules.js";
import { num, cap, gradeText, yardsText, clean, manOf, resultOf, isAway } from "./result-words.js";

export const FOUL_NAME = cap(FOUL);
export const FOUL_SHORT = "Pass interference";

// The first template of a list that holds, as { id, text }.
const pick = (list, f) => {
  const t = list.find((x) => x.when(f));
  return t ? { id: t.id, text: t.say(f) } : { id: "", text: "" };
};
const T = (id, when, say) => ({ id, when, say });

// ------------------------------------------------------------- the engine's words

const escape = (t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const SLOT = "\u0001";
const FACTS = new Set(["caught", "thrown"]);

// Patterns for one of SCREEN_WORDS' templates, whatever fills it. Its
// figures may change the words around them, so several fills are tried.
function patternsOf(key, word) {
  if (typeof word === "string") return [new RegExp(`^${escape(clean(word))}$`)];
  if (FACTS.has(key)) {
    const filled = clean(word(...[0, 1, 2, 3].map((i) => `${SLOT}${i}${SLOT}`)));
    return [new RegExp(`^${escape(filled).replace(new RegExp(`${SLOT}\\d${SLOT}`, "g"), "(.+?)")}$`)];
  }
  const fills = [0, 1, 987654].map((n) => escape(clean(word(n, 987653))).replace(/98765\d/g, "\\d+"));
  return [...new Set(fills)].map((f) => new RegExp(`^${f}$`));
}
const PATTERNS = [...Object.entries(SCREEN_WORDS), ...Object.entries(OPTION_WORDS), ...Object.entries(SHOVEL_WORDS)].flatMap(([key, word]) => patternsOf(key, word).map((re) => [key, re]));

const OPTION_PATTERNS = Object.entries(OPTION_WORDS).flatMap(([key, word]) => patternsOf(key, word));

// Which of the engine's screen sentences `t` is: { key, who, by } or null.
export function screenWord(t) {
  const line = clean(t);
  if (!line) return null;
  for (const [key, re] of PATTERNS) {
    const m = re.exec(line);
    if (m) return FACTS.has(key) ? { key, who: m[1], by: m[3] } : { key, who: "", by: "" };
  }
  return null;
}

// "clear" or "grey" when the grade's reason is the screen rule's, else "".
export function screenWhy(why) {
  const t = clean(why);
  if (!t) return "";
  if (t.startsWith(clean(SCREEN_WORDS.whyClear)) || t.startsWith(clean(SHOVEL_WORDS.whyClear))) return "clear";
  if (t.startsWith(clean(SCREEN_WORDS.whyGrey)) || t.startsWith(clean(SHOVEL_WORDS.whyGrey))) return "grey";
  return "";
}

// ------------------------------------------------------------------ the facts

export const isScreenFlag = (r) => !!r && r.kind === "penalty" && (r.why === FOUL || (!!r.penalty && r.penalty.foul === FOUL));

// "situation" or "daily". `mode` is the game's own where the caller has it.
export function screenMode(s, entry, mode = "") {
  if (mode === "situation" || mode === "daily") return mode;
  const sc = entry && entry.scenario;
  if ((s && s.clockCtx) || (entry && entry.twoPt) || (sc && (typeof sc.isTwoPt === "boolean" || sc.situationCall))) return "situation";
  return "daily";
}

const yardsOf = (n) => `${n} yd`;
// Whole yards, and "just" where rounding would misstate the edge.
export const passAt = (pass) => (pass < 1 ? "just past the line" : `${yardsOf(Math.round(pass))} past the line`);
export const blockAt = (contact) => (contact < SCREEN.legalContact + 0.5 ? `over ${yardsOf(SCREEN.legalContact)} downfield` : `${yardsOf(Math.round(contact))} downfield`);

// Everything the templates read about a risky screen, or null for any other play.
export function screenFacts(s, entry, { mode = "", over = null } = {}) {
  const r = resultOf(s, entry);
  if (!r) return null;
  const g = (entry && entry.grade) || {};
  const ti = (s && s.throwInfo) || null;
  const call = (g.checks && g.checks.screen) || (ti && ti.screen) || null;
  const accepted = isScreenFlag(r);
  if (!accepted && (!call || !call.zone || call.zone === "legal")) return null;
  // (An interception keeps its own story.)
  if (!accepted && (isAway(s, r) || !["complete", "incomplete"].includes(r.kind))) return null;
  const pen = (accepted && r.penalty) || {};
  const c = { ...pen, ...(call || {}) };
  const notes = Array.isArray(g.notes) ? g.notes : [];
  const said = (k) => {
    for (const n of notes) {
      const w = screenWord(n);
      if (w && w[k]) return /^an? /i.test(w[k]) ? "" : w[k];
    }
    return "";
  };
  const name = (id) => {
    if (!id) return "";
    const m = manOf(s, id);
    if (m && m.label) return String(m.label);
    for (const list of [g.film, g.everyThrow, [g.best, g.best && g.best.second]]) {
      const row = Array.isArray(list) && list.find((x) => x && x.id === id && x.label);
      if (row) return String(row.label);
    }
    return "";
  };
  const caught = accepted || r.kind === "complete";
  const outcome = accepted ? "accepted" : r.kind === "complete" && (r.declined || c.outcome === "declined") ? "declined" : caught ? "spared" : "missed";
  const targetId = (ti && ti.targetId) || c.catcher || r.catcher || null;
  const catcherId = (caught && (c.catcher || r.catcher)) || targetId;
  const was = (accepted && r.calledBack) || {};
  const sc = (entry && entry.scenario) || {};
  const down = num(s && s.down) ? s.down : num(sc.down) ? sc.down : 0;
  const togo = num(s && s.togo) ? s.togo : num(sc.togo) ? sc.togo : 0;
  const cost = Math.max(0, Math.round(num(pen.yards) ? pen.yards : accepted && num(r.yards) ? -r.yards : num(c.yards) ? c.yards : SCREEN.penalty));
  const zone = c.zone === "clear" ? "clear" : "grey";
  const limit = screenCap({ zone });
  const coached = (k) => [SCREEN_WORDS, OPTION_WORDS, SHOVEL_WORDS].some((W) => W[k] && notes.includes(W[k]));
  const only = !!c.noAway || coached("coachOnly");
  const told = only || coached("coachRun") || coached("coachAway");
  return {
    outcome,
    accepted,
    caught,
    zone,
    mode: screenMode(s, entry, mode),
    two: !!((entry && entry.twoPt) || sc.isTwoPt),
    over: over ? over.kind || "over" : "",
    cost,
    half: cost < SCREEN.penalty,
    td: !!was.td,
    back: num(was.yards) ? Math.round(was.yards) || 0 : 0,
    yards: num(r.yards) ? r.yards : 0,
    down,
    togo,
    pass: num(c.pass) ? c.pass : 0,
    contact: num(c.contact) ? c.contact : 0,
    risk: num(c.risk) ? c.risk : null,
    who: name(catcherId) || said("who"),
    by: name(c.by) || said("by"),
    shovel: !!c.shovel || Object.values(SHOVEL_WORDS).some((w) => notes.includes(w) || (typeof g.why === "string" && g.why.startsWith(w))),
    // A screen inside another play, where nobody blocks before the throw.
    option: !!c.option || !!(s && s.screen && s.screen.option) || notes.some((n) => typeof n === "string" && OPTION_PATTERNS.some((re) => re.test(clean(n)))),
    run: told ? coached("coachRun") : !!(s && s.setup && s.setup.scramble),
    // A throwaway was a way out.
    away: !only && down < 4 && !((entry && entry.twoPt) || sc.isTwoPt),
    why: screenWhy(g.why),
    play: num(g.play) ? g.play : null,
    cap: num(c.cap) ? c.cap : limit.cap,
    before: num(c.was) ? c.was : null,
  };
}

// ------------------------------------------------------------------ templates

const Who = (f) => f.who || "The receiver";
const By = (f) => f.by || "a receiver";
const at = (f) => passAt(f.pass);
const blk = (f) => blockAt(f.contact);
const known = (f) => f.pass > 0;

export const SCREEN_LINES = {
  // What an accepted flag took away.
  back: [
    T("back-td", (f) => f.accepted && f.td && !f.two, () => "Touchdown called back."),
    T("back-gain", (f) => f.accepted && !f.two && !f.td && f.back >= 1, (f) => `${f.back}-yd gain called back.`),
    T("back-catch", (f) => f.accepted && (f.two || (!f.td && f.back < 1)), () => "Catch called back."),
  ],
  // What it means for the game: only a Situation replays the down.
  after: [
    T("after-two", (f) => f.accepted && f.two, () => "The try is no good."),
    T("after-daily", (f) => f.accepted && !f.two && f.mode === "daily", () => "This Daily snap is used."),
    T("after-clock", (f) => f.accepted && !f.two && f.mode === "situation" && (f.over === "clock" || f.over === "expired"), () => "No time left to replay the down."),
    T("after-over", (f) => f.accepted && !f.two && f.mode === "situation" && !!f.over && f.over !== "clock" && f.over !== "expired", () => "The drive is over."),
    T("after-replay", (f) => f.accepted && !f.two && f.mode === "situation" && !f.over, () => "Replay the down."),
  ],
  // Why it was a foul, or risked one.
  why: [
    T("why-caught", (f) => f.caught && f.pass > 0 && f.contact > 0, (f) => `${Who(f)} caught it ${at(f)} while ${By(f)} blocked ${blk(f)}.`),
    T("why-thrown", (f) => !f.caught && f.pass > 0 && f.contact > 0, (f) => `The throw${f.who ? ` to ${f.who}` : ""} was headed ${at(f)} while ${By(f)} blocked ${blk(f)}.`),
    T("why-bare", (f) => !(f.pass > 0 && f.contact > 0), () => "Thrown past the line with a receiver blocking downfield."),
  ],
  // What the officials did when the play stood.
  call: [
    T("call-fourth", (f) => f.outcome === "declined" && f.down >= 4 && f.yards < f.togo, () => "Defense declined the flag after a stop on 4th down."),
    T("call-loss", (f) => f.outcome === "declined" && !(f.down >= 4 && f.yards < f.togo) && f.yards <= -f.cost && f.yards < 0, () => "Defense declined the flag and took the loss instead."),
    T("call-declined", (f) => f.outcome === "declined" && !(f.down >= 4 && f.yards < f.togo) && !(f.yards <= -f.cost && f.yards < 0), () => "Defense declined the flag. The result stands."),
    T("call-spared", (f) => f.outcome === "spared", () => "No flag this time, but that throw risked one."),
    T("call-missed", (f) => f.outcome === "missed", () => SCREEN_WORDS.notCaught),
  ],
  // The same, when another reason holds the line above it.
  gist: [
    T("gist-declined", (f) => !f.option && f.outcome === "declined", () => "Flag declined for a throw past the line with blockers out."),
    T("gist-declined-option", (f) => !!f.option && f.outcome === "declined", () => "Flag declined for a throw past the line with a receiver blocking."),
    T("gist-spared", (f) => !f.option && f.outcome === "spared", () => "No flag, but a catch past the line with blockers out risked one."),
    T("gist-spared-option", (f) => !!f.option && f.outcome === "spared", () => "No flag, but a catch past the line with a receiver blocking risked one."),
    T("gist-missed", (f) => !f.option && f.outcome === "missed", () => "No flag, but a throw past the line with blockers out risked one."),
    T("gist-missed-option", (f) => !!f.option && f.outcome === "missed", () => "No flag, but a throw past the line with a receiver blocking risked one."),
  ],
  // The coaching.
  coach: [
    T("coach-screen", (f) => !f.shovel, () => "Throw the screen on time so he catches it behind the line."),
    T("coach-shovel", (f) => !!f.shovel, () => SHOVEL_WORDS.coachOnly),
  ],
  late: [
    T("late-run", (f) => !f.option && f.away && f.run, () => "Once he turns upfield with blockers out, throw it away or run."),
    T("late-run-option", (f) => !!f.option && f.away && f.run, () => "Once he turns upfield, throw it away or run."),
    T("late-away", (f) => !f.option && f.away && !f.run, () => "Once he turns upfield with blockers out, throw it away."),
    T("late-away-option", (f) => !!f.option && f.away && !f.run, () => "Once he turns upfield, throw it away."),
  ],
  // The breakdown's facts. (The headline already gives the usual cost.)
  cost: [
    T("cost-half", (f) => f.accepted && !f.two && f.half && f.cost > 0, (f) => `Inside your own ${SCREEN.penalty * 2} it costs half the distance: ${yardsOf(f.cost)}.`),
    T("cost-none", (f) => f.accepted && !f.two && f.cost === 0, () => "This close to your goal line it costs no yards."),
  ],
  odds: [
    T("odds-clear", (f) => f.zone === "clear" && f.caught, () => "With the catch and the block that deep, it always draws a flag."),
    T("odds-clear-miss", (f) => f.zone === "clear" && !f.caught, () => "Caught there, that throw always draws a flag."),
    T("odds-grey", (f) => f.zone === "grey" && f.risk !== null && f.risk > 0 && f.risk < 1, (f) => `Grey area: officials flag a catch like that about ${Math.min(99, Math.max(1, Math.round(f.risk * 100)))}% of the time.`),
  ],
  // The same under the breakdown's figures, which give the chance.
  zone: [
    T("zone-clear", (f) => f.zone === "clear", () => "With the throw and the block that deep, a catch always draws a flag."),
    T("zone-grey", (f) => f.zone === "grey", () => "Grey area: whether this draws a flag is up to the officials."),
  ],
  limit: [
    T("limit-held", (f) => f.play !== null && f.before !== null && f.before > f.cap, (f) => `That risk holds the grade to ${gradeText(f.cap)}, flag or no flag.`),
  ],
  // The teach tape's caption at the catch.
  tape: [
    T("tape-accepted", (f) => !f.option && f.accepted, (f) => `Caught ${at(f)} with blockers out. Get it out sooner.`),
    T("tape-accepted-option", (f) => !!f.option && f.accepted, (f) => `Caught ${at(f)} with a receiver blocking. Get it out sooner.`),
    T("tape-declined", (f) => !f.option && f.outcome === "declined", (f) => `Caught ${at(f)} with blockers out.`),
    T("tape-declined-option", (f) => !!f.option && f.outcome === "declined", (f) => `Caught ${at(f)} with a receiver blocking.`),
    T("tape-spared", (f) => !f.option && f.outcome === "spared", (f) => `Risky catch ${at(f)} with blockers out.`),
    T("tape-spared-option", (f) => !!f.option && f.outcome === "spared", (f) => `Risky catch ${at(f)} with a receiver blocking.`),
    T("tape-missed", (f) => !f.option && f.outcome === "missed", (f) => `Risky throw ${at(f)} with blockers out.`),
    T("tape-missed-option", (f) => !!f.option && f.outcome === "missed", (f) => `Risky throw ${at(f)} with a receiver blocking.`),
  ],
};

export const lineOf = (group, f) => pick(SCREEN_LINES[group], f);
const say = (group, f) => lineOf(group, f).text;
const join = (...xs) => xs.filter(Boolean).join(" ");

// ------------------------------------------------------------------ outcome

// The headline's parts for an accepted flag.
export function screenOutcome(s, entry, opts) {
  const f = screenFacts(s, entry, opts);
  if (!f) return null;
  if (f.accepted) return { title: "Flag", yards: f.two ? "" : yardsText(-f.cost), tag: { text: FOUL_SHORT, tone: "warn" }, tone: "warn" };
  if (f.outcome === "declined") return { tag: { text: "Flag declined", tone: "warn" } };
  return null;
}

// ------------------------------------------------------------------ reason

const TAG = { declined: "Flag declined", spared: "Risked a flag", missed: "Risked a flag" };

// The reason for a risky screen, given `plain`, what the slab would have
// said of the grade's own reason. Null leaves `plain` as it is.
export function screenReason(s, entry, plain, opts) {
  const f = screenFacts(s, entry, opts);
  if (!f) return null;
  const why = say("why", f);
  const coach = say("coach", f);
  if (f.accepted) {
    const back = say("back", f);
    const after = say("after", f);
    const rest = !f.why && plain && plain.text ? plain.full : "";
    const screen = { outcome: f.outcome, foul: FOUL_NAME, back, after, why, coach };
    return { id: "screen", tag: "", text: why, full: join(why, rest), link: join(back, after), screen };
  }
  const tag = TAG[f.outcome];
  const screen = { outcome: f.outcome, foul: "", back: "", after: "", why, coach };
  if (f.why) return { id: "screen", tag, text: why, full: why, link: say("call", f), screen };
  return { id: "screen", tag, text: plain.text, full: plain.full, link: say("gist", f), screen };
}

// ------------------------------------------------------------------ lower third

// The few lines under the lower third's headline, or null.
export function screenLower(s, entry, opts) {
  const f = screenFacts(s, entry, opts);
  if (!f) return null;
  if (f.accepted) return { outcome: f.outcome, head: FOUL_NAME, lines: [join(say("back", f), say("after", f)), say("why", f), say("coach", f)] };
  return { outcome: f.outcome, head: "", lines: [say("gist", f)] };
}

// ------------------------------------------------------------------ end of day

// One line for a list of snaps.
export function screenSummary(s, entry, opts) {
  const f = screenFacts(s, entry, opts);
  if (!f) return "";
  if (f.accepted) return join(`${FOUL_NAME}.`, say("back", f), say("why", f));
  return join(say("call", f), say("why", f));
}

// What a day's list adds under that line: the coaching first.
export function screenMore(s, entry, opts) {
  const f = screenFacts(s, entry, opts);
  if (!f) return null;
  return { link: f.accepted ? say("after", f) : "", notes: [say("coach", f), say("cost", f), say("odds", f), say("limit", f)].filter(Boolean) };
}

// ------------------------------------------------------------------ breakdown

// Whether `note` is one of the engine's own screen notes, which the section
// below says in its place.
export function screenNotes(s, entry) {
  const f = screenFacts(s, entry);
  if (!f) return () => false;
  const g = entry.grade;
  const r = resultOf(s, entry);
  const call = g.checks && g.checks.screen;
  const own = new Set();
  if (call && s && s.byId && s.throwInfo && s.setup) for (const n of screenFeedback(s, call, r)) own.add(clean(n));
  return (n) => own.has(clean(n)) || !!screenWord(n) || REWORDED.test(clean(n));
}

// The drive's own wording of the same news (app/situations-flow.js).
const REWORDED = new RegExp(`^Flag: ${escape(FOUL)}\\b`);

const VERDICT = { accepted: ["Flag", "bad"], declined: ["Declined", "warn"], spared: ["No flag", "warn"], missed: ["No flag", "warn"] };
const depth = (v) => `${Math.max(0.1, v).toFixed(1)} yd`;

// The breakdown's section, or null. `said` is the slab's reason.
export function screenSection(s, entry, said, opts) {
  const f = screenFacts(s, entry, opts);
  if (!f) return null;
  const stats = [];
  if (f.pass > 0) stats.push({ label: f.caught ? "Caught past line" : "Aimed past line", value: depth(f.pass), tone: "warn", hint: "Yards beyond the line of scrimmage" });
  if (f.contact > 0) stats.push({ label: f.by ? `${f.by} blocked at` : "Block at", value: depth(f.contact), tone: "warn", hint: `Yards beyond the line. Up to ${yardsOf(SCREEN.legalContact)} is legal` });
  if (f.risk !== null && f.risk > 0) stats.push({ label: "Flag chance", value: `${Math.round(f.risk * 100)}%`, tone: f.zone === "clear" ? "bad" : "warn", hint: "How often officials flag a catch like this" });
  const told = !!said && said.text === say("why", f);
  // (The figures above already give the depths and the chance of a flag.)
  const notes = [
    !f.accepted && !told ? say("call", f) : "",
    told || known(f) ? "" : say("why", f),
    f.accepted ? "" : say("coach", f),
    say("late", f),
    say("cost", f),
    say("zone", f),
    say("limit", f),
  ].filter(Boolean);
  const [text, tone] = VERDICT[f.outcome];
  return { id: "screen", title: f.accepted || f.outcome === "declined" ? FOUL_SHORT : "Flag risk", verdict: { text, tone }, stats, notes };
}

// ------------------------------------------------------------------ tape

// { text, aside } for the catch point, or null.
export function screenTape(s, entry) {
  const f = screenFacts(s, entry);
  if (!f) return null;
  const aside = f.accepted ? "Interference" : f.outcome === "declined" ? "Flag declined" : "No flag";
  return { text: known(f) ? say("tape", f) : say("why", f), aside };
}

// ------------------------------------------------------------------ help

const spelled = (n) => `${n} ${n === 1 ? "yard" : "yards"}`;
export const SCREEN_TIP = ["Screens stay behind the line", "Caught past the line with receivers blocking downfield, it's a flag. Just past it is a grey area."];

// The help screen's group on the rule, in the shape of its other groups.
// `mode`: "daily", "situation", or "" outside a game.
export function screenHelp(mode = "") {
  const then = mode === "situation" ? "and the down is replayed" : mode === "daily" ? "and the snap is used" : "In a Situation the down is replayed; in the Daily the snap is used";
  const cost = `The catch comes back and it costs ${spelled(SCREEN.penalty)}${mode === "situation" || mode === "daily" ? `, ${then}.` : `. ${then}.`}`;
  const row = (action, hint) => ({ keys: [], gesture: "", action, hint });
  return {
    id: "screens",
    title: "Screen passes",
    rows: [
      row("Throw it on time", "An on-time screen is always caught behind the line. Hold it too long and he drifts upfield."),
      row(FOUL_NAME, `A catch past the line while a receiver blocks more than ${spelled(SCREEN.legalContact)} downfield. ${cost}`),
      row("The grey area", `Just past the line, or with a block just past ${spelled(SCREEN.legalContact)}, officials sometimes let it go. From ${spelled(SCREEN.clearPass)} past the line with a block ${spelled(SCREEN.clearContact)} downfield, a catch always draws a flag.`),
      row("RPOs and the shovel", "The same rule covers a bubble on an RPO and the shovel option. Receivers turn to block for those once you throw. Handing off or keeping it to run never risks this flag."),
      row("The risk is graded", "A throw that risks a flag costs grade whether or not one is thrown. Once he turns upfield and a flag is at risk, throw it away."),
    ],
  };
}

// `groups` with the rule's group after the one about play, where the rule is on.
export function withScreenHelp(groups, on, mode = "") {
  if (!on || !groups.length) return groups;
  const at = groups.findIndex((g) => g.id === "pocket");
  const i = at >= 0 ? at + 1 : Math.min(1, groups.length);
  return [...groups.slice(0, i), screenHelp(mode), ...groups.slice(i)];
}
