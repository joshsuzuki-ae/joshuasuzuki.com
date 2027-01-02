// What the result slab, the breakdown and the teach tape say about a finished
// play. Pure: reads the snap and its graded entry, changes neither, and runs
// under Node. The grade and its reasons are the engine's (sim/grading.js);
// this only words and arranges them so they sit beside the outcome.
import { tierOf, TIER_LABEL } from "../../../js/sim/grading.js";
import { GOAL_OPP } from "../../../js/sim/field.js";
import { num, cap, low, stop, bare, sec, gradeText, yardsText, sentences, clean, manOf, routeName, jersey, GAINS, resultOf, isAway, isThrow, converted } from "./result-words.js";
import { otherCatcher, otherCatchTag, UNSTUDIED } from "./result-facts.js";
import { isScreenFlag, screenOutcome, screenReason } from "./screen-card-model.js";
export * from "./result-words.js";
export * from "./screen-card-model.js";
export * from "./result-breakdown-model.js";
export * from "./result-tape-model.js";
export * from "./result-transport-model.js";
export * from "./tools-result-model.js";

// ------------------------------------------------------------------ outcome

const KIND = { complete: "Complete", incomplete: "Incomplete", int: "Intercepted", sack: "Sacked", scramble: "Scramble", run: "Run", delay: "Delay of game" };
const MISS = { "broken up": "Broken up", tipped: "Tipped", "batted at the line": "Batted down", contested: "Contested", "off target": "Off target", overthrown: "Overthrown", uncatchable: "Uncatchable", "out of bounds": "Out of bounds" };
const OVER = { downs: ["Turnover on downs", "bad"], safety: ["Safety", "bad"], clock: ["Time expired", ""] };
function kindWord(s, r) {
  if (r.kind === "int") return r.pick6 ? "Pick six" : "Intercepted";
  if (r.kind === "sack") return r.fumble ? "Strip sack" : "Sacked";
  if (r.kind === "incomplete") return isAway(s, r) ? "Throwaway" : r.why === "dropped" ? "Dropped" : "Incomplete";
  if (r.kind === "scramble") return s && s.drop && s.drop.option ? "QB keep" : "Scramble";
  return KIND[r.kind] || cap(String(r.kind || "Play over"));
}

// { kind, title, yards, target, tags: [{ text, tone }], tone }
// `over`: how a situation's drive ended on this play (series.over), if it did.
export function outcomeOf(s, entry, { over = null, mode = "" } = {}) {
  const r = resultOf(s, entry);
  if (!r) return { kind: "none", title: over ? "Time expired" : "Play over", yards: "", target: "", tags: [], tone: "" };
  if (r.kind === "run" && s && s.run && s.runAwaitingFilm && !entry) return { kind: "run", title: "Run", yards: "", target: "", tags: [], tone: "" };
  const tags = [];
  const tag = (text, tone = "") => text && tags.push({ text, tone });
  const flag = screenOutcome(s, entry, { over, mode });
  const word = flag && flag.title ? flag.title : kindWord(s, r);
  const two = entry && entry.twoPt;
  const gain = GAINS.has(r.kind);
  const y = num(r.yards) ? r.yards : 0;
  let title = word;
  let tone = "";
  if (two) {
    title = two.good ? "2-Pt Good" : "2-Pt No Good";
    tone = two.good ? "good" : "bad";
    if (r.kind !== "complete") tag(word);
  } else if (r.td && gain) {
    title = "Touchdown";
    tone = "good";
    if (r.kind !== "complete") tag(word);
  } else if (entry && entry.firstDown && gain) {
    title = "First down";
    tone = "good";
    if (r.kind !== "complete") tag(word);
  } else if (r.kind === "int" || r.kind === "sack" || r.kind === "delay" || (gain && Math.round(y) < 0)) tone = "bad";

  if (flag && flag.title) {
    if (!two) tone = flag.tone;
    tag(flag.tag.text, flag.tag.tone);
  } else if (flag) tag(flag.tag.text, flag.tag.tone);
  if (r.kind === "incomplete") tag(MISS[r.why]);
  if (r.kind === "sack" && r.fumble) tag(r.turnover ? "Fumble lost" : "Ball recovered", r.turnover ? "bad" : "");
  if (r.oob && gain && !r.td) tag("Out of bounds");
  if (!two && over && OVER[over.kind]) {
    tag(...OVER[over.kind]);
    if (OVER[over.kind][1]) tone = "bad";
  }
  const ti = s && s.throwInfo;
  const meant = otherCatchTag(s, r);
  if (meant) tags.unshift({ text: meant, tone: "" });
  const tgt = ti && !ti.throwaway && isThrow(s, r) ? otherCatcher(s, r) || manOf(s, ti.targetId) : null;
  const yards = r.kind === "incomplete" || r.kind === "int" || two || !num(r.yards) ? "" : yardsText(r.yards);
  if (flag && flag.title) return { kind: r.kind, title, yards: flag.yards, target: "", tags, tone, flag: true };
  return { kind: r.kind, title, yards, target: tgt && tgt.label ? String(tgt.label) : "", tags, tone };
}

// { value, text, tier, label }. The label is always the grade's own tier, so
// it never repeats the outcome beside it.
export function gradeOf(g) {
  if (!g) return null;
  const value = num(g.play) ? g.play : null;
  const tier = tierOf(value);
  return { value, text: gradeText(value), tier, label: TIER_LABEL[tier] };
}

// ------------------------------------------------------------------- reason

// One predicate each: when the grade and the outcome point different ways,
// the reason line opens by saying what was graded.
export const QUALIFIERS = [
  { id: "miss-plus", tag: "Credit for the read", when: (c) => c.throw && c.kind === "incomplete" && c.play > 0 },
  { id: "miss-even", tag: "Graded on the read", when: (c) => c.throw && c.kind === "incomplete" && c.play === 0 },
  { id: "pick", tag: "Graded on the read", when: (c) => c.throw && c.kind === "int" && c.play > -1 },
  { id: "gain-minus", tag: "Graded on the read", when: (c) => c.gain && c.play < 0 && (c.yards >= 1 || c.converted) },
  { id: "loss-plus", tag: "Credit for the read", when: (c) => c.gain && c.play > 0 && c.yards < 1 && !c.converted },
  { id: "loss-even", tag: "Graded on the read", when: (c) => c.gain && c.play === 0 && c.yards < 1 && !c.converted },
  { id: "sack-even", tag: "No charge", when: (c) => c.kind === "sack" && c.play >= 0 },
];

export function facts(s, entry) {
  const g = entry.grade;
  const r = resultOf(s, entry) || {};
  const ti = (s && s.throwInfo) || null;
  const checks = g.checks || {};
  const row = ti && ti.targetId && Array.isArray(g.everyThrow) ? g.everyThrow.find((x) => x.id === ti.targetId) || null : null;
  const tgt = ti && !ti.throwaway ? manOf(s, ti.targetId) : null;
  return {
    s: s || {},
    g,
    r,
    ti,
    checks,
    row,
    kind: r.kind,
    play: num(g.play) ? g.play : null,
    throw: isThrow(s, r) || isScreenFlag(r),
    gain: GAINS.has(r.kind),
    yards: num(r.yards) ? Math.round(r.yards) : 0,
    converted: converted(entry, r),
    two: !!entry.twoPt,
    who: tgt && tgt.label ? String(tgt.label) : "",
    moving: checks.feet ? !!checks.feet.off : !!(s && s.setup && s.setup.scramble && s.scramble && !s.optionKeep),
    // What his feet did under free scrambling (grading.js freeGrade).
    feet: checks.feet || null,
  };
}

// How late the press was past the read's own moment, in seconds.
function lateBy(c) {
  const at = c.ti ? c.ti.commandT ?? c.ti.t : null;
  if (c.row && num(c.row.idealT) && num(at) && at > c.row.idealT) return at - c.row.idealT;
  for (const n of c.g.notes || []) {
    const m = /^Late: released at [\d.]+ s, ([\d.]+) s after/.exec(n || "");
    if (m) return Number(m[1]);
  }
  if (pastBeat(c)) return pastBeat(c);
  return c.checks.lateBy > 0 ? c.checks.lateBy : null;
}

// Past the last beat, timed at the press where there is a windup, as
// grading.js times it.
function pastBeat(c) {
  const at = c.ti ? (c.ti.windT !== undefined ? c.ti.commandT ?? c.ti.t : c.ti.t) : null;
  return num(at) && num(c.s.lastBeat) && at > c.s.lastBeat ? at - c.s.lastBeat : 0;
}

function lateWords(c) {
  const d = lateBy(c);
  return d && d >= 0.15 ? `${d.toFixed(1)} s late` : "late";
}

const FAULTS = {
  late: (c) => lateWords(c),
  "missed the call at the line": () => "missed protection call",
  "threw into the trap": () => "threw into the trap",
  "the wrong read": () => "wrong read",
  "a better read was there": () => "a better read was there",
  "off the mark": () => "off the mark",
  "the throw was off the mark": () => "off the mark",
  "into a defender": () => "into a defender",
};

const BETTER = "a better read was there";

function faults(text, c) {
  const parts = text.toLowerCase().split(", ");
  return parts.every((p) => FAULTS[p]) ? parts.map((p) => FAULTS[p](c)) : null;
}

export function readWord(c, sound) {
  if (c.g.best && c.g.best.none) return "Best left";
  if (sound || c.checks.decision === "sound") return "Sound read";
  if (c.checks.decision === "right") return "Right read";
  // A bare worth is the key's lead read, whatever letter the key gave it.
  if (c.throw && c.row && !c.moving) return c.g.best && c.ti && c.g.best.id === c.ti.targetId ? "Right read" : "Sound read";
  return "";
}

function timingWord(c, how, beat) {
  if (beat) return `a beat ${beat}`;
  if (c.moving || /on the move/.test(how)) return "on the move";
  if (c.checks.verdict === "anticipation") return "with anticipation";
  if (c.checks.timing === "late") return "a hair late";
  if (c.checks.timing === "on" || /on time/.test(how)) return "on time";
  return "";
}

export const WORTH = /^(?:A dime: (\d+) yards? in the air|Through the sticks in the air: (\d+) yards?|(\d+) yards? in the air(, short of the sticks)?|(Underneath))(, (?:on time|on the move)(?: and on the money)?)?(?:: the expected play)?$/;

// The worth of a read (read-ladder.js readWorth, grading.js unkeyedThrow),
// led by the read and its timing. Claims about the sticks stay only where
// the play agrees with them.
function worthWords(m, c, st) {
  const [, deep, sticks, mid, short, under, how = ""] = m;
  const keyed = Number(deep || sticks || mid || 0);
  // The key's depth is typical for the read; a yard or two past the actual gain reads as a mistake.
  const n = c.kind === "complete" && c.yards > 0 && keyed > c.yards && keyed - c.yards <= 3 ? c.yards : keyed;
  const head = [readWord(c, st.sound), timingWord(c, how, st.beat)].filter(Boolean).join(", ");
  const togo = num(c.s.togo) ? c.s.togo : Infinity;
  const goalToGo = num(c.s.los) && c.s.los + togo >= GOAL_OPP;
  const toGoal = num(c.s.los) ? Math.round(GOAL_OPP - c.s.los) : Infinity;
  const aim = c.ti && c.ti.aim && num(c.ti.aim.y) && num(c.s.los) ? c.ti.aim.y - c.s.los : null;
  let depth;
  if (under) depth = "short throw";
  // The key's depth can pass the goal line, where a gain stops.
  else if (toGoal > 0 && (n >= toGoal || (c.r.td && n > c.yards))) {
    // A first down converts too; only a score was caught in the end zone.
    const scored = c.kind === "complete" && (c.two ? c.converted : !!c.r.td);
    if (scored) depth = aim === null || aim >= toGoal - 0.5 ? "caught in the end zone" : `${Math.max(1, Math.round(aim))} yd in the air`;
    else if (c.kind === "complete" && !c.two && aim !== null && aim >= 1 && aim < toGoal - 0.5) depth = `${Math.max(1, Math.min(Math.round(aim), c.yards))} yd in the air`;
    else depth = c.kind === "complete" ? "thrown toward the end zone" : "throw to the end zone";
  } else if (sticks && !c.two && !goalToGo && n >= Math.round(togo) - 1) {
    if (c.kind === "complete" && c.converted) depth = `${n} yd in the air, past the sticks`;
    else if (c.kind === "incomplete") depth = `${n}-yd throw past the sticks`;
    else depth = `${n} yd in the air`;
  } else if (short && !c.two && !goalToGo && c.kind === "complete" && !c.converted) depth = `${n} yd in the air, short of the sticks`;
  else depth = c.kind === "complete" ? `${n} yd in the air` : `${n}-yd throw`;
  // A short throw that moved the chains: say where the yards came from.
  if ((short || under) && c.kind === "complete" && c.converted && !c.two && aim !== null && aim < togo && c.r.yards - Math.max(0, aim) >= 2) depth += ", the rest after the catch";
  st.worth = true;
  return head ? `${cap(head)}: ${depth}` : cap(depth);
}

function betterWords(m) {
  const [, who, rest] = m;
  if (!rest) return `${who} was the better read`;
  let k;
  if ((k = /^(caught|a success) (\d+)% of the time, against (\d+)% for the .+$/.exec(rest))) return `${who} was the better read: ${k[2]}% vs ${k[3]}% ${k[1] === "caught" ? "catch rate" : "success"}`;
  if ((k = /^(-?\d+) yards? a throw, against (-?\d+) for the .+$/.exec(rest))) return `${who} was the better read: ${k[1]} vs ${k[2]} yd a throw`;
  if ((k = /^the (.+) is picked (\d+)% of the time$/.exec(rest))) return `${who} was the better read: the ${k[1]} gets picked ${k[2]}% of the time`;
  return `${who} was the better read: ${rest}`;
}

// One sentence of the engine's reason in the slab's words. "" drops a
// sentence the outcome or the grade already says.
function reword(line, c, st) {
  let t = bare(line);
  let m;
  if (/^A danger play$/.test(t) || /^Then threw it away$/.test(t) || /^A scramble$/.test(t)) return "";
  if ((m = /^A beat (early|late), and it was there too$/.exec(t))) return (st.beat = m[1]), "";
  if (t === "A sound read") return (st.sound = true), "";
  if ((m = WORTH.exec(t))) return worthWords(m, c, st);
  if ((m = /^Into a ([\d.]+)-yard window$/.exec(t))) return (st.extra.push(`into a ${m[1]}-yd window`), "");
  if (t === "With the rush on him") return (st.extra.push("under pressure"), "");
  if (t === "And the call at the line beat the look") return (st.lift = "Your pre-snap call beat the look"), "";
  if ((m = /^A sound read, worth no more than the answer's (.+)$/.exec(t))) return `${[readWord(c, true), timingWord(c, "", st.beat)].filter(Boolean).join(", ")}, capped at the answer's ${m[1]}`;
  if (t === "The expected play") return "The expected play";

  if ((m = /^(\S+) was the better read(?:: (.+))?$/.exec(t))) return betterWords(m);
  if ((m = /^(\d+)% of these throws are picked$/.exec(t))) return `${m[1]}% of these throws are picked`;
  if ((m = /^The best of what was left: the (.+) is caught (\d+)% of the time$/.exec(t))) return `Best left: the ${m[1]} is caught ${m[2]}%`;

  // Faults, alone or with what became of the ball.
  if ((m = /^(.+?)(?:: (picked|a defender got to it))?$/.exec(t))) {
    const f = faults(m[1], c);
    if (f) {
      if (f.length === 1 && /late$/.test(f[0]) && !m[2]) {
        if (c.row && num(c.row.idealT) && f[0] !== "late") return `${cap(f[0])} (his moment was ${sec(c.row.idealT)})`;
        if (pastBeat(c) >= 0.15) return `${pastBeat(c).toFixed(1)} s past the last beat`;
      }
      // "A better read was there" is a clause of its own: the throw's faults lead.
      const better = f.length > 1 && f.includes(BETTER);
      const said = cap(better ? `${f.filter((x) => x !== BETTER).join(", ")}, and ${BETTER}` : f.join(", "));
      if (!m[2] || m[2] === "picked") return said;
      return better ? `${said}. A defender got to it` : `${said}, and a defender got to it`;
    }
    if ((m = /^(\S+) was the open man then(?:: (picked|a defender got to it))?$/.exec(t))) {
      const man = (c.s.offense || []).find((p) => p.label === m[1]);
      const route = man && man.route && man.route.name && !/block/i.test(man.route.name) ? ` on the ${routeName(man.route.name).toLowerCase()}` : "";
      return `${m[1]} was the open man${route}${m[2] && m[2] !== "picked" ? ", and a defender got to yours" : ""}`;
    }
  }

  if ((m = /^(Early|Late)( to \S+)?: (\d+)% of throws on that beat are picked$/.exec(t))) return `${m[1]}${m[2] || ""}: ${m[3]}% of throws then are picked`;
  if ((m = /^(Early|Late)( to \S+)?: (he hadn't cleared .+?|by then .+?)(?: yet)?$/.exec(t))) return `${m[1]}${m[2] || ""}: ${m[3].replace("had got to him", "had reached him")}`;
  if ((m = /^A throw there is (caught|a success) (\d+)% of the time, against (\d+)% on his beat$/.exec(t))) return `${m[2]}% vs ${m[3]}% ${m[1] === "caught" ? "catch rate" : "success"} on his beat`;
  if ((m = /^A throw there gains (-?\d+) yards?, against (-?\d+) on his beat$/.exec(t))) return `${m[1]} vs ${m[2]} yd on his beat`;
  if ((m = /^He got away with it(?:; (.+))?$/.exec(t))) return (st.escaped = m[1] || true), "";
  if ((m = /^Thrown( to \S+)? before he was on time \(from ([\d.]+) s\)(?:: the expected play)?$/.exec(t))) return `${/: the expected play$/.test(t) ? "Early" : "Too early"}${m[1] || ""} (on time from ${sec(Number(m[2]))})`;
  if ((m = /^His first beat was too early as well: the throw is a beat later, at ([\d.]+) s$/.exec(t))) return `His moment was ${sec(Number(m[1]))}`;
  if ((m = /^His first beat was too early as well: (\d+)% of throws there are picked$/.exec(t))) return `${m[1]}% of throws on his first beat are picked`;
  if (t === "His first beat was too early as well, and a defender got to it") return "His first beat was too early too, and a defender got to it";
  if ((m = /^(A sound read, )?[Bb]etween the beats, a shade before he came clear(?:: the expected play)?$/.exec(t))) return `${m[1] ? "Sound read" : "Right man"}, a shade early`;
  // Only what the grade did: the man may be a read or the checkdown, and a
  // note beside this may fault the throw.
  if ((m = UNSTUDIED.exec(t))) return `The throw to ${m[1]} costs nothing and earns no extra credit`;

  // Holding the ball.
  if ((m = /^Held it: (\S+) was the (answer|best of what was left) at ([\d.]+) s$/.exec(t))) return (st.held = true), `${c.feet && c.feet.early ? "Took off and kept it too long" : "Held too long"}: ${m[1]} was ${m[2] === "answer" ? "the answer" : "best left"} at ${sec(Number(m[3]))}`;
  if (t === "Held it past the last beat") return "Held past the last beat";
  // (Where his feet brought the sack on, the fumble doubles what it cost.)
  if (t === "And the ball came out") return c.feet && ["into", "left", "short"].includes(c.feet.fault) ? ((st.lost = true), "") : "";
  if ((m = /^Backed up (\d+) yards? behind his drop and took a \d+-yard loss$/.exec(t))) return `Backed up ${m[1]} yd behind the drop`;

  // Sacks that cost nothing: the qualifier says so.
  if (t === "Not his: the ball was coming out on time") return "The ball was coming out on time";
  if (t === "Not his: the rush got home before the read came open") return "The rush got home before the read came open";
  if (t === "Sacked soon after the answer's moment: no charge") return "The rush got home just after the answer's moment";
  if (t === "The sack costs nothing") return "Nothing better was there";
  if ((m = /^(No good answer.*?): the sack costs nothing$/.exec(t))) return m[1];
  if (t === "The call at the line would have picked him up") return "A protection call would have picked him up";
  if (t === "A rusher came free and the hot throw was there") {
    const rv = c.s.protectionReview;
    const free = rv && Array.isArray(rv.free) ? rv.free : [];
    const who = free.length === 1 && /^No\. \d+$/.test(jersey(c.s, free[0])) ? jersey(c.s, free[0]) : free.length > 1 ? `${free.length} rushers` : "A rusher";
    return `${who} came free: missed the hot throw`;
  }
  if ((m = /^(\S+) was the answer$/.exec(t))) {
    const b = c.g.best;
    return `${m[1]} was the answer${b && b.simulated && !b.none && String(b.label) === m[1] && num(b.t) && b.t > 0 ? ` at ${sec(b.t)}` : ""}`;
  }

  // Free scrambling (grading.js FEET_WORDS).
  if (t === "Threw on the run in a clean pocket") return (st.hard = "Ran in a clean pocket"), "";
  if (t === "Broke into a run before the rush came") return (st.hard = "Ran before the rush came"), "";
  if (t === "Incomplete on the move: the expected play") return "Sound throw on the move";
  if (t === "Incomplete after escaping the rush: the expected play") return "Escaped the rush and got it out";
  if (t === "Incomplete off schedule: the expected play") return "Sound throw off schedule";
  if (/^Incomplete (on the move|off schedule|after escaping the rush)$/.test(t)) return "";
  if (t === "Ran into the defense from a clean pocket") return "Ran into the rush from a clean pocket";
  if (t === "Escaped the rush in the pocket and got it out: the expected play") return "Escaped the rush and got it out";
  if (t === "Left a clean pocket with the play still on and was sacked") return "Left a clean pocket too soon";
  if ((m = /^Cut his drop (\d+) yards? short before the sack$/.exec(t))) return `Cut the drop ${m[1]} yd short`;
  if ((m = /^Drifted (\d+) yards? behind his drop before the sack$/.exec(t))) return `Drifted ${m[1]} yd behind the drop`;
  if ((m = /^Wandered (\d+) yards? around the pocket before the sack$/.exec(t))) return `Wandered ${m[1]} yd around the pocket`;
  if (t === "Escaped pressure, then was run down") return "Escaped the rush, then got run down";

  // Scrambles, throwaways, runs, flags.
  if (/^(?:.*: )?[Mm]ade a play with his legs: (?:a touchdown run|the (?:touchdown|first down))$/.test(t)) {
    if (st.held) return "Won it back with your legs";
    if (st.count) return "Still made a play with your legs";
    const none = /^(No good answer.*?): /.exec(t);
    return none ? `${none[1]}: made a play with your legs` : "Made a play with your legs";
  }
  if (t === "A scramble: the expected play") return c.moving && !(c.feet && !c.feet.pressed) ? "Left the pocket under pressure" : "The expected play";
  if ((m = /^(No good answer.*?): a scramble is the expected play$/.exec(t))) return `${m[1]}, so a scramble was right`;
  if ((m = /^(No good answer.*?): throwing it away is the expected play$/.exec(t))) return `${m[1]}, so throwing it away was right`;
  if (t === "Left a clean pocket with the play still on") return "Left a clean pocket too soon";
  if (t === "Left a clean pocket and threw it away") return "Left a clean pocket too soon";
  if (t === "Threw it away from a clean pocket") return "Threw it away with time";
  if (t === "Threw it away under pressure: the expected play") return "Safe throwaway under pressure";
  if (t === "Got outside under pressure and threw it away: the expected play") return "Got outside under pressure";
  if (t === "A called run: nothing of the quarterback's to grade") return "Called run: nothing for the QB to grade";
  if (t === "The right read at the mesh: the expected play") return "Right read at the mesh";
  if (/^The right read, and he kept it for the (touchdown|first down)$/.test(t)) return "Right read at the mesh";
  if (t === "The wrong read at the mesh") return "Wrong read at the mesh";
  if (t === "Delay of game: the clock is his") return "The play clock ran out";
  if ((m = /^Ran backward with the ball for a loss of \d+ yards?$/.exec(t))) return "Ran backward with the ball";
  if ((m = /^Ran backward into his own end zone, a loss of \d+ yards?$/.exec(t))) return "Ran backward into your own end zone";
  if ((m = /^Good check to the run: (.+) \((\d+) in the box against (\d+) blockers\)$/.exec(t))) return `Good check to the run: ${m[2]} in the box vs ${m[3]} blockers`;

  // The clock's own calls, which judge the throw chosen and not how it ended.
  if ((m = /^Sideline throw protecting a lead stops the clock \((\d+)%\)$/.exec(t))) return c.r.td ? "With a lead, a sideline throw risked stopping the clock" : `With a lead, this sideline throw stops the clock${m[1] === "100" ? "" : ` ${m[1]}% of the time`}`;
  if ((m = /^Low-odds throw protecting a lead stops the clock (\d+)% of the time$/.exec(t))) return c.r.td ? "With a lead, this risky throw could have stopped the clock" : `With a lead, this risky throw stops the clock ${m[1]}% of the time`;
  if ((m = /^In bounds short of the goal with (.+)$/.exec(t))) return c.r.td ? `A throw that usually ends in bounds short of the goal with ${m[1]}` : `A throw in bounds short of the goal with ${m[1]}`;
  if ((m = /^In bounds burns clock you don't have with (.+)$/.exec(t))) return `${c.r.td ? "A throw that usually ends in bounds" : "A throw in bounds"} burns clock you can't spare with ${m[1]}`;
  if (t === "Delay of game triggered a 10-second runoff that ended it") return "A 10-second runoff ended it";
  if (t === "Threw it away on 4th down — turns the ball over on downs") return "A 4th-down throwaway gives the ball away";

  return t.replace(/:? the expected play$/, "").replace(/\b(\d+) yards\b/g, "$1 yd") || "The expected play";
}

const CLOCK_TAIL = / (Tackled in bounds(?: with .*?)?: the clock [^.]+\.|Out of bounds stops the clock\.|Forced out of bounds: the clock stops\.|Taking the sack [^.]+ for another snap\.)$/;

function explain(why, c, st) {
  let t = clean(why);
  let clock = "";
  const tail = CLOCK_TAIL.exec(t);
  if (tail) {
    clock = bare(tail[1]);
    t = t.slice(0, tail.index);
  }
  let limit = "";
  t = t.replace(/, but worth no more than the answer's ([+-]?[\d.]+)\./, (_, v) => ((limit = `Capped at the answer's ${v}`), "."));
  t = t.replace(/, but worth no more than the ([+-]?[\d.]+) the answer was worth as called\./, (_, v) => ((limit = `Capped at ${v} by the busted call`), "."));
  Object.assign(st, { beat: "", sound: false, worth: false, held: false, escaped: false, extra: [], lift: "", count: 0, hard: false, lost: false });
  const out = [];
  for (const line of sentences(t)) {
    const w = reword(line, c, st);
    if (w) {
      out.push(w);
      st.count++;
    }
  }
  if (st.extra.length) {
    const i = out.length - 1;
    if (i >= 0 && st.worth) out[i] = `${out[i]}, ${st.extra.join(", ")}`;
    else out.push(cap(st.extra.join(", ")));
  }
  const own = !!c.feet && (c.feet.fault === "left" || (st.held && c.moving));
  if (st.held && !own && out.length > 1 && st.worth) out[1] = `Then a ${low(out[1])}`;
  else if (own && out.length > 1 && st.worth) {
    // The fault leads; a catch that won some of it back follows.
    if (c.kind !== "complete" || c.play < 0) out.splice(1, 1);
    else {
      out[1] = `Then a ${low(out[1])}`;
      // (Short enough that the slab keeps it.)
      if (out[0].length + out[1].length + 3 > REASON_ROOM) out[1] = out[1].split(": ")[0].replace(/, on the move$/, "");
    }
  }
  // A late checkdown a defender had closed on (check-track.js): that is why
  // it is a danger play, so it rides with the lateness and is never cut.
  if (out[1] === "A defender had already closed on the back") {
    const [late, ...more] = out[0].replace(/ \(his moment was [^)]+\)$/, "").split(", ");
    out.splice(0, 2, `${late}: a defender had already closed on the back`, ...more);
  }
  // A throwaway and the answer it passed up read as one line, as a hold does.
  if (out.length > 1 && /^(Threw it away with time|Left a clean pocket too soon)$/.test(out[0]) && /^\S+ was the answer/.test(out[1])) out.splice(0, 2, `${out[0]}: ${out[1]}`);
  if (!out.length && st.escaped && st.escaped !== true) out.push(cap(st.escaped)), (st.escaped = true);
  if (!out.length && (st.sound || st.beat)) out.push([readWord(c, st.sound), timingWord(c, "", st.beat)].filter(Boolean).join(", "));
  // A plus that came from the call at the line alone leads with the call.
  if (st.lift) {
    if (c.play === 0.5) out.unshift(st.lift);
    else out.push(st.lift);
  }
  // What running in a clean pocket cost rides with the read, so it is never cut.
  if (st.hard) {
    const cost = c.feet && num(c.feet.cost) && c.feet.cost > 0 ? ` (${gradeText(-c.feet.cost)})` : "";
    const ran = `${st.hard}${cost}`;
    if (out.length) out[0] = `${out[0].replace(/, (?:the rest after the catch|under pressure|into a [\d.]+-yd window)/g, "")}. ${ran}`;
    else out.push(ran);
  }
  if (st.lost && out.length) out[0] = `${out[0]}, and the ball came out`;
  // The cap is why the grade is what it is, so it rides with the first sentence.
  if (limit && out.length) out[0] = `${out[0]}. ${limit}`;
  else if (limit) out.push(limit);
  // The clock ending a drive matters more than the read's depth.
  if (clock) {
    if (/runs out|another snap/.test(clock)) out.unshift(clock);
    else out.push(clock);
  }
  return out.filter(Boolean).map((x) => stop(cap(x)));
}

// As many whole sentences as fit, and always the first.
function fit(parts, room) {
  let out = parts[0] || "";
  for (let i = 1; i < parts.length; i++) {
    if (out.length + 1 + parts[i].length > room) break;
    out += ` ${parts[i]}`;
  }
  return out;
}

export const REASON_ROOM = 96;
const CLOCK_FAULT = /^(Tackled in bounds|In bounds) short of the goal|^In bounds burns clock|protecting a lead stops the clock/;

// What became of a ball that wasn't caught, in the engine's own terms.
const FATE = {
  "off target": "Off target",
  "broken up": "Broken up",
  contested: "Knocked loose",
  tipped: "Tipped in the lane",
  "batted at the line": "Batted at the line",
  overthrown: "Overthrown",
  uncatchable: "Uncatchable ball",
  "out of bounds": "Out of bounds",
};
const STOPPED = /(?:Broken up|Contested|Tipped): ((?:the|a) [a-zA-Z ]+?) (closed on it|got a hand on it) in the air\./;
const SAVED = /((?:the|a) [a-zA-Z ]+?) got a hand on it(?: in the air)?\. (Nothing to change; t|T)hat one's his\./;
export const PICK_RISK = /^Graded on the decision \((\d+)% pick risk/;

// The line that ties a grade to an outcome pointing the other way. The
// engine keeps it among its notes; here it stands beside the reason.
// { text, covers } where `covers` matches the note it was taken from.
function linkOf(id, c, st, said) {
  const notes = (c.g.notes || []).map(clean);
  const find = (re) => {
    for (const n of notes) {
      const m = re.exec(n);
      if (m) return m;
    }
    return null;
  };
  const basis = c.throw && !(c.feet && c.moving && c.feet.fault) ? (c.moving ? "Graded on the read" : "Graded on read and timing") : "Graded on the decision";
  let m;
  switch (id) {
    case "miss-plus":
    case "miss-even": {
      // Off schedule only a catch earns more.
      if (c.feet && c.moving && id === "miss-even") {
        if (c.g.best && c.g.best.none) return { text: "", covers: null };
        if (c.feet.inside) return { text: FATE[c.r.why] ? `${FATE[c.r.why]}. Graded on the escape.` : "Graded on the escape.", covers: MISS_NOTE };
        const only = "Off schedule, only a catch earns extra.";
        return { text: FATE[c.r.why] ? `${FATE[c.r.why]}. ${only}` : only, covers: MISS_NOTE };
      }
      if ((m = find(SAVED))) return { text: `${cap(m[1])} got a hand on it. ${m[2] === "T" || (c.feet && c.feet.fault) ? "That one's his." : "Nothing to change."}`, covers: SAVED };
      const same = "graded the same caught or not.";
      if ((m = find(STOPPED))) return { text: `${cap(m[1])} ${m[2]}, but ${same}`, covers: STOPPED };
      if (/off the mark|defender got to/i.test(said)) return { text: cap(same), covers: null };
      if (c.r.why === "dropped") return { text: `Catchable ball, ${same}`, covers: MISS_NOTE };
      return { text: FATE[c.r.why] ? `${FATE[c.r.why]}, but ${same}` : cap(same), covers: MISS_NOTE };
    }
    case "pick":
      // What was graded and no more: excusing the pick would argue with a
      // reason that faults the throw.
      return { text: `${basis}, not the interception.`, covers: find(PICK_RISK) ? PICK_RISK : null };
    case "gain-minus":
      if (st.escaped) return { text: st.escaped === true ? "You got away with it." : `You got away with it. ${stop(cap(st.escaped))}`, covers: null };
      return { text: `${basis}, not the ${c.throw ? "catch" : "yards"}.`, covers: null };
    case "clock":
      return { text: `Graded on clock management, not the ${c.kind === "int" ? "interception" : c.gain && c.yards < 1 ? "yards" : "catch"}.`, covers: null };
    case "loss-plus":
    case "loss-even":
      return { text: `${basis}, not the yards.`, covers: null };
    default:
      return { text: "", covers: null };
  }
}
// The plain notes on a miss, which the link above already carries.
const MISS_NOTE = /^(?:(?:Right read, on time|The best of what was left, on time)\. .*)?(?:Dropped\. Catchable ball|Off target: it came down|Contested at the catch point|Tipped in the lane|Incomplete: the ball wasn't catchable)/;

// { id, tag, text, full, link }: `tag` qualifies the grade against the
// outcome, `text` is the slab's one line, `full` everything the grade gave
// and `link` what ties a grade to an outcome that points the other way.
export function reasonOf(s, entry, opts) {
  return reasoned(s, entry, opts).reason;
}

// `opts`: { mode, over } for a flagged screen (screen-card-model.js).
export function reasoned(s, entry, opts) {
  const g = entry && entry.grade;
  if (!g) return { reason: { id: "", tag: "", text: "", full: "", link: "" }, covers: null };
  const plain = plainReason(s, entry, g);
  const screen = screenReason(s, entry, plain.reason, opts);
  return screen ? { reason: screen, covers: null } : plain;
}

function plainReason(s, entry, g) {
  const c = facts(s, entry);
  let q = c.play === null ? null : QUALIFIERS.find((x) => x.when(c)) || null;
  if (q && CLOCK_FAULT.test(g.why || "")) q = { id: "clock", tag: "Graded on the clock" };
  else if (q && c.feet && c.moving && c.throw && (q.id === "miss-even" || c.feet.fault)) q = { id: q.id, tag: "Graded on the decision" };
  else if (q && !c.throw && c.gain && !/at the mesh|^The right read/.test(g.why || "")) q = { id: q.id, tag: c.play > 0 ? "Credit for the decision" : "Graded on the decision" };
  const st = {};
  let parts = explain(g.why || (g.notes && g.notes[0]) || "", c, st);
  if (!parts.length) parts = [stop(c.play === null ? "Nothing to grade on this play" : "The expected play")];
  const tag = q ? q.tag : "";
  const { text: link, covers } = q && g.why ? linkOf(q.id, c, st, parts[0]) : { text: "", covers: null };
  if (typeof st.escaped === "string" && !link) parts.push(stop(cap(st.escaped)));
  const text = fit(parts, REASON_ROOM - (link ? 24 : tag.length));
  return { reason: { id: q ? q.id : "", tag, text, full: parts.join(" "), link }, covers };
}
