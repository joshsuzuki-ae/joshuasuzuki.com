// What the result slab, the breakdown and the teach tape say about a finished
// play. Pure: reads the snap and its graded entry, changes neither, and runs
// under Node. The grade and its reasons are the engine's (sim/grading.js);
// this only words and arranges them so they sit beside the outcome.
import { tierOf, playText, TIER_LABEL, filmRead } from "../../../js/sim/grading.js";
import { COVERAGES, shellLabel } from "../../../js/sim/defense.js";
import { GOAL_OPP } from "../../../js/sim/field.js";
import { LATE } from "../../../js/sim/read-ladder.js";

const num = (v) => typeof v === "number" && Number.isFinite(v);
const cap = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : "");
const low = (t) => (t && /^[A-Z][a-z]/.test(t) && !/^(Lion|Ram|Mike|Will|Sam|No\.)/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
const stop = (t) => {
  const s = String(t || "").trim();
  return !s || /[.!?…]$/.test(s) ? s : `${s}.`;
};
const bare = (t) => String(t || "").trim().replace(/[.]$/, "");
const pct = (v) => (num(v) ? `${Math.round(v * 100)}%` : "–");
const sec = (v, d = 1) => (num(v) ? `${v.toFixed(d)} s` : "–");

// The broadcast face has no minus sign of its own.
export const gradeText = (play) => playText(num(play) ? play : null).replace("\u2212", "-");

export function yardsText(v) {
  const n = Math.round(v) || 0;
  return `${n > 0 ? "+" : ""}${n}`;
}

// Text from the engine, made safe to print.
export function tidy(t) {
  if (typeof t !== "string") return "";
  return t
    .replace(/\p{Extended_Pictographic}\uFE0F?/gu, "")
    .replace(/\s+/g, " ")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/:{2,}/g, ":")
    .replace(/(^|[^.])\.\.(?!\.)/g, "$1.")
    .replace(/(^|[^\d.])[+−-]0(?![\d.])/g, "$10")
    .replace(/(^|[^\d.])1 (yards|yds)\b/g, "$11 yard")
    .replace(/(moved it \d+\.\d) yards\b/g, "$1 yd")
    .replace(/(^|[^\d.])[+−-]0\.0\b/g, "$10.0")
    .trim();
}

// Sentences, keeping "No. 54" and decimals whole.
export function sentences(t) {
  const s = tidy(t);
  if (!s) return [];
  const out = [];
  let from = 0;
  const re = /[.!?]+(?=\s+["“A-Z0-9#])/g;
  let m;
  while ((m = re.exec(s))) {
    const end = m.index + m[0].length;
    const piece = s.slice(from, end);
    if (/\bNo\.$/.test(piece)) continue;
    out.push(piece.trim());
    from = end;
  }
  const rest = s.slice(from).trim();
  if (rest) out.push(rest);
  return out;
}

const DEFENDERS = { MIKE: "Mike", WILL: "Will", SAM: "Sam", NB: "nickel", DIME: "dime back", LCB: "corner", RCB: "corner", FS: "free safety", SS: "strong safety", LE: "end", RE: "end", LDT: "tackle", RDT: "tackle", NT: "nose tackle" };
const defenderWords = (t) => t.replace(/\b([Tt]he) (MIKE|WILL|SAM|NB|DIME|LCB|RCB|FS|SS|LE|RE|LDT|RDT|NT)\b/g, (_, the, k) => `${the} ${DEFENDERS[k]}`);
const clean = (t) => defenderWords(tidy(t));

const manOf = (s, id) => (id && s && s.byId && s.byId[id]) || null;
const jersey = (s, id) => {
  const d = manOf(s, id);
  return !d ? "" : d.num ? `No. ${d.num}` : d.label || "";
};
const listOf = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] || "");
const slideWord = (v) => (v < 0 ? "Lion" : "Ram");

// ------------------------------------------------------------------ outcome

const KIND = { complete: "Complete", incomplete: "Incomplete", int: "Intercepted", sack: "Sacked", scramble: "Scramble", run: "Run", delay: "Delay of game" };
const MISS = { "broken up": "Broken up", tipped: "Tipped", "batted at the line": "Batted down", contested: "Contested", "off target": "Off target", overthrown: "Overthrown", uncatchable: "Uncatchable", "out of bounds": "Out of bounds" };
const OVER = { downs: ["Turnover on downs", "bad"], safety: ["Safety", "bad"], clock: ["Time expired", ""] };
const GAINS = new Set(["complete", "run", "scramble"]);

const resultOf = (s, entry) => (entry && entry.result) || (s && s.result) || null;
const isAway = (s, r) => !!r && r.kind === "incomplete" && (r.why === "thrown away" || !!(s && s.throwInfo && s.throwInfo.throwaway));
const isThrow = (s, r) => !!r && (r.kind === "complete" || r.kind === "int" || (r.kind === "incomplete" && !isAway(s, r)));
const converted = (entry, r) => (entry && entry.twoPt ? !!entry.twoPt.good : !!(r && (r.td || (entry && entry.firstDown))));

function kindWord(s, r) {
  if (r.kind === "int") return r.pick6 ? "Pick six" : "Intercepted";
  if (r.kind === "sack") return r.fumble ? "Strip sack" : "Sacked";
  if (r.kind === "incomplete") return isAway(s, r) ? "Throwaway" : r.why === "dropped" ? "Dropped" : "Incomplete";
  if (r.kind === "scramble") return s && s.drop && s.drop.option ? "QB keep" : "Scramble";
  return KIND[r.kind] || cap(String(r.kind || "Play over"));
}

// { kind, title, yards, target, tags: [{ text, tone }], tone }
// `over`: how a situation's drive ended on this play (series.over), if it did.
export function outcomeOf(s, entry, { over = null } = {}) {
  const r = resultOf(s, entry);
  if (!r) return { kind: "none", title: over ? "Time expired" : "Play over", yards: "", target: "", tags: [], tone: "" };
  if (r.kind === "run" && s && s.run && s.runAwaitingFilm && !entry) return { kind: "run", title: "Run", yards: "", target: "", tags: [], tone: "" };
  const tags = [];
  const tag = (text, tone = "") => text && tags.push({ text, tone });
  const word = kindWord(s, r);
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

  if (r.kind === "incomplete") tag(MISS[r.why]);
  if (r.kind === "sack" && r.fumble) tag(r.turnover ? "Fumble lost" : "Ball recovered", r.turnover ? "bad" : "");
  if (r.oob && gain && !r.td) tag("Out of bounds");
  if (!two && over && OVER[over.kind]) {
    tag(...OVER[over.kind]);
    if (OVER[over.kind][1]) tone = "bad";
  }
  const ti = s && s.throwInfo;
  const tgt = ti && !ti.throwaway && isThrow(s, r) ? manOf(s, ti.targetId) : null;
  const yards = r.kind === "incomplete" || r.kind === "int" || two || !num(r.yards) ? "" : yardsText(r.yards);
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

function facts(s, entry) {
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
    throw: isThrow(s, r),
    gain: GAINS.has(r.kind),
    yards: num(r.yards) ? Math.round(r.yards) : 0,
    converted: converted(entry, r),
    two: !!entry.twoPt,
    who: tgt && tgt.label ? String(tgt.label) : "",
    moving: !!(s && s.setup && s.setup.scramble && s.scramble && !s.optionKeep),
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

const pastBeat = (c) => (c.ti && num(c.ti.t) && num(c.s.lastBeat) && c.ti.t > c.s.lastBeat ? c.ti.t - c.s.lastBeat : 0);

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

function faults(text, c) {
  const parts = text.toLowerCase().split(", ");
  return parts.every((p) => FAULTS[p]) ? parts.map((p) => FAULTS[p](c)) : null;
}

function readWord(c, sound) {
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

const WORTH = /^(?:A dime: (\d+) yards? in the air|Through the sticks in the air: (\d+) yards?|(\d+) yards? in the air(, short of the sticks)?|(Underneath))(, (?:on time|on the move)(?: and on the money)?)?(?:: the expected play)?$/;

// The worth of a read (read-ladder.js readWorth, grading.js unkeyedThrow),
// led by the read and its timing. Claims about the sticks stay only where
// the play agrees with them.
function worthWords(m, c, st) {
  const [, deep, sticks, mid, short, under, how = ""] = m;
  const n = Number(deep || sticks || mid || 0);
  const head = [readWord(c, st.sound), timingWord(c, how, st.beat)].filter(Boolean).join(", ");
  const togo = num(c.s.togo) ? c.s.togo : Infinity;
  const goalToGo = num(c.s.los) && c.s.los + togo >= GOAL_OPP;
  const toGoal = num(c.s.los) ? Math.round(GOAL_OPP - c.s.los) : Infinity;
  const aim = c.ti && c.ti.aim && num(c.ti.aim.y) && num(c.s.los) ? c.ti.aim.y - c.s.los : null;
  let depth;
  if (under) depth = "short throw";
  // The key's depth can pass the goal line, where a gain stops.
  else if (toGoal > 0 && (n >= toGoal || (c.r.td && n > c.yards))) {
    const scored = c.kind === "complete" && c.converted;
    if (scored) depth = aim === null || aim >= toGoal - 0.5 ? "caught in the end zone" : `${Math.max(1, Math.round(aim))} yd in the air`;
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
      const said = cap(f.join(", "));
      return m[2] && m[2] !== "picked" ? `${said}, and a defender got to it` : said;
    }
    if ((m = /^(\S+) was the open man then(?:: (picked|a defender got to it))?$/.exec(t))) return `${m[1]} was the open man${m[2] && m[2] !== "picked" ? ", and a defender got to yours" : ""}`;
  }

  if ((m = /^(Early|Late)( to \S+)?: (\d+)% of throws on that beat are picked$/.exec(t))) return `${m[1]}${m[2] || ""}: ${m[3]}% of throws then are picked`;
  if ((m = /^(Early|Late)( to \S+)?: (he hadn't cleared .+?|by then .+?)(?: yet)?$/.exec(t))) return `${m[1]}${m[2] || ""}: ${m[3].replace("had got to him", "had reached him")}`;
  if ((m = /^A throw there is (caught|a success) (\d+)% of the time, against (\d+)% on his beat$/.exec(t))) return `${m[2]}% vs ${m[3]}% ${m[1] === "caught" ? "catch rate" : "success"} on his beat`;
  if ((m = /^A throw there gains (-?\d+) yards?, against (-?\d+) on his beat$/.exec(t))) return `${m[1]} vs ${m[2]} yd on his beat`;
  if ((m = /^He got away with it(?:; (.+))?$/.exec(t))) return m[1] ? cap(m[1]) : "";
  if ((m = /^Thrown( to \S+)? before he was on time \(from ([\d.]+) s\)(?:: the expected play)?$/.exec(t))) return `Too early${m[1] || ""} (on time from ${sec(Number(m[2]))})`;
  if ((m = /^(A sound read, )?[Bb]etween the beats, a shade before he came clear(?:: the expected play)?$/.exec(t))) return `${m[1] ? "Sound read" : "Right man"}, a shade early`;
  if ((m = /^The answer key studied no throw to (\S+): the expected play$/.exec(t))) return `No study of a throw to ${m[1]}`;

  // Holding the ball.
  if ((m = /^Held it: (\S+) was the (answer|best of what was left) at ([\d.]+) s$/.exec(t))) return (st.held = true), `Held too long: ${m[1]} was ${m[2] === "answer" ? "the answer" : "best left"} at ${sec(Number(m[3]))}`;
  if (t === "Held it past the last beat") return "Held past the last beat";
  if (t === "And the ball came out") return "";
  if ((m = /^Backed up (\d+) yards? behind his drop and took a \d+-yard loss$/.exec(t))) return `Backed up ${m[1]} yd behind the drop`;

  // Sacks that cost nothing: the qualifier says so.
  if (t === "Not his: the ball was coming out on time") return "The ball was coming out on time";
  if (t === "Not his: the rush got home before the read came open") return "The rush got home before the read came open";
  if (t === "Sacked soon after the answer's moment: no charge") return "The rush got home just after the answer's moment";
  if (t === "The sack costs nothing") return "Nothing better was there";
  if ((m = /^(No good answer.*?): the sack costs nothing$/.exec(t))) return m[1];
  if (t === "The call at the line would have picked him up") return "A protection call would have picked him up";

  // Scrambles, throwaways, runs, flags.
  if (/^(?:.*: )?[Mm]ade a play with his legs: (?:a touchdown run|the (?:touchdown|first down))$/.test(t)) {
    if (st.held) return "Won it back with your legs";
    if (st.count) return "Still made a play with your legs";
    const none = /^(No good answer.*?): /.exec(t);
    return none ? `${none[1]}: made a play with your legs` : "Made a play with your legs";
  }
  if (t === "A scramble: the expected play") return c.moving ? "Left the pocket under pressure" : "The expected play";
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

function explain(why, c) {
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
  const st = { beat: "", sound: false, worth: false, held: false, extra: [], lift: "", count: 0 };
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
  if (st.held && out.length > 1 && st.worth) out[1] = `Then a ${low(out[1])}`;
  if (!out.length && (st.sound || st.beat)) out.push([readWord(c, st.sound), timingWord(c, "", st.beat)].filter(Boolean).join(", "));
  // A plus that came from the call at the line alone leads with the call.
  if (st.lift) {
    if (c.play === 0.5) out.unshift(st.lift);
    else out.push(st.lift);
  }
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

// { id, tag, text, full }: `tag` qualifies the grade against the outcome,
// `text` is the slab's one line and `full` everything the grade gave.
export function reasonOf(s, entry) {
  const g = entry && entry.grade;
  if (!g) return { id: "", tag: "", text: "", full: "" };
  const c = facts(s, entry);
  let q = c.play === null ? null : QUALIFIERS.find((x) => x.when(c)) || null;
  if (q && CLOCK_FAULT.test(g.why || "")) q = { id: "clock", tag: "Graded on the clock" };
  else if (q && !c.throw && c.gain && !/at the mesh|^The right read/.test(g.why || "")) q = { id: q.id, tag: c.play > 0 ? "Credit for the decision" : "Graded on the decision" };
  let parts = explain(g.why || (g.notes && g.notes[0]) || "", c);
  if (!parts.length) parts = [stop(c.play === null ? "Nothing to grade on this play" : "The expected play")];
  const tag = q ? q.tag : "";
  const text = fit(parts, REASON_ROOM - (tag ? tag.length : 0));
  return { id: q ? q.id : "", tag, text, full: parts.join(" ") };
}

// ---------------------------------------------------------------- breakdown

const TIMING = {
  on: ["On time", "good"],
  anticipation: ["Anticipation", "good"],
  earlyBeatSound: ["A beat early", "good"],
  lateBeatSound: ["A beat late", "good"],
  step: ["A shade early", ""],
  early: ["Too early", "warn"],
  earlyBeat: ["A beat early", "warn"],
  lateBeat: ["A beat late", "warn"],
  lateGone: ["Late", "bad"],
};
const DECISION = { right: ["Right read", "good"], sound: ["Sound read", "good"], worse: ["Worse read", "warn"], trap: ["Trap", "bad"] };

function timingOf(c) {
  const k = c.checks;
  if (!c.throw || !k.timing) return null;
  if (c.moving) return ["On the move", ""];
  if (k.verdict === "late") return k.keeps || k.lateBy <= LATE ? ["A hair late", ""] : ["Late", k.lateBy > 0.8 ? "bad" : "warn"];
  if (TIMING[k.verdict]) return TIMING[k.verdict];
  if (k.timing === "late") return k.lateBy > LATE ? ["Late", "warn"] : ["On time", "good"];
  return k.timing === "early" ? ["Early", "warn"] : ["On time", "good"];
}

function decisionOf(c) {
  const why = c.g.why || "";
  if (c.throw && c.checks.decision !== "right" && c.checks.decision !== "sound" && sentences(why).some((x) => WORTH.test(bare(x)))) {
    const w = readWord(c, false);
    if (w) return w === "Best left" ? [w, ""] : DECISION[w === "Right read" ? "right" : "sound"];
  }
  if (c.throw && DECISION[c.checks.decision]) {
    if (c.g.best && c.g.best.none && c.checks.decision === "sound") return ["Best left", ""];
    return DECISION[c.checks.decision];
  }
  if (/wrong read at the mesh/.test(why)) return ["Wrong read", "warn"];
  if (/right read/.test(why) && !c.throw) return ["Right read", "good"];
  if (/^Held it/.test(why)) return ["Held too long", "warn"];
  if (/^Left a clean pocket|^Threw it away from a clean pocket/.test(why)) return ["Left it early", "warn"];
  if (/^Ran backward|^Backed up/.test(why)) return ["Ran backward", "warn"];
  return null;
}

// Where each of the engine's notes belongs. First match wins.
const NOTE_HOME = [
  ["drop", /^(Touchdown!|2-Pt conversion (good!|failed\.)|Moves the chains: .*|Gain of .*|Loss of .*|No gain\.|Scrambled (for the first down|in for the touchdown)\.|Scramble for .*|QB keep for .*|Handed off: .*|Delay of game\. The play clock hit zero\.)$/],
  ["drop", /^\d+ rushed and all \d+ were accounted for\.$|^Protection held: /],
  ["drop", /^Right read\. Graded as the read, not the roll\.$/],
  ["timing", /^(Late|Early|A shade early|Anticipation|Rhythm):|^Threw before the top of the drop/],
  ["protection", /came free|looped inside on a twist|^Your protection call|^Max protect|^The answer started before the snap/],
  ["defense", /in the box against \d+ blockers\.$/],
  ["notes", /was the check to|^Relayed the call|^Busted assignment|^The radio cut out|^The wind moved|^Graded on the box|^The end stayed home/],
  ["decision", /./],
];
const homeOf = (n) => NOTE_HOME.find(([, re]) => re.test(n))[0];

// The coverage's description, held to what this snap's rush really was.
export function blurbFor(blurb, rush) {
  let t = clean(blurb);
  if (!rush || !num(rush.rushers)) return t;
  const n = rush.rushers;
  const free = rush.free || 0;
  t = t.replace("Everyone is manned up and six or more come.", n >= 6 ? "$&" : "Everyone is manned up.");
  if (n !== 5) t = t.replace(": five come, one safety deep.", ": one safety deep.").replace("Five-man zone pressure:", "Zone pressure:");
  if (n !== 6 || !free) t = t.replace("Six rushers; the back can't block both. Hot throw now.", free ? "Hot throw now." : "");
  if (n !== 4) t = t.replace("they showed six at the line but only four rushed, one of them a linebacker, and a lineman dropped.", "they showed more rush at the line than they sent, and a lineman dropped.");
  return tidy(t);
}

function rushOf(s) {
  const rv = s && s.protectionReview;
  if (rv && num(rv.rushers)) return { rushers: rv.rushers, free: (rv.free || []).length };
  if (s && Array.isArray(s.rushers) && s.rushers.length) return { rushers: s.rushers.length, free: s.protection && s.protection.free ? s.protection.free.length : 0 };
  return null;
}

const stat = (label, value, tone = "") => ({ label, value: String(value), tone });

function decisionNotes(c, notes) {
  const out = [];
  for (let n of notes) {
    let m;
    if ((m = /^On schedule: /.exec(n))) continue;
    if (/^Graded on the decision/.test(n)) continue;
    if ((m = /^Sacked (from the blind side )?at [\d.]+ s\.\s*(.*)$/.exec(n))) {
      n = m[2].replace(/The ball came out\./, "").trim();
      // The reason already charges the hold, or clears him of it.
      if (/^You got to the last beat and held it/.test(n) && (/^Held it/.test(c.g.why || "") || c.play >= 0)) n = "";
      if (!n) continue;
    }
    n = n.replace(/^(Right read, on time|The best of what was left, on time)\. /, "").replace(/ ?Graded (as the read|the same caught or not)\.$/, "");
    // The outcome already names how the ball fell.
    if (/^(Dropped|Broken up|Tipped|Batted at the line|Contested|Off target|Overthrown|Uncatchable|Out of bounds|Incomplete)\.$/.test(n)) continue;
    n = n.replace(/^(Dropped|Broken up|Batted at the line)\. /, "").replace(/^Off target: /, "").replace(/^Incomplete: /, "");
    n = cap(n);
    if (n === "Was there really nothing?" && (/was the answer/.test(c.g.why || "") || c.g.best)) continue;
    n = n.replace(/^Picked\. /, "").replace(/^Picked by the (.+?)\. The ball went to his leverage\.$/, (_, d) => `The ${d} had the leverage.`);
    if (/^He ran you down outside the pocket\./.test(n) && /Run down outside the pocket/.test(c.g.why || "")) n = n.replace(/^He ran you down outside the pocket\. /, "");
    if (/^Threw it away( with time| once the rush closed| outside the pocket)?\.$/.test(n)) continue;
    if (/^Escaped a clean pocket and threw it away\.$/.test(n)) continue;
    n = n.replace(/^Threw it away with time\. /, "").replace(/^Smart throwaway( outside the pocket)?\. /, "");
    if (/^No good answer was there, so you took off/.test(n) && /No good answer/.test(c.g.why || "")) continue;
    if (/was the open man at release\.$/.test(n) && (c.g.why || "").includes(n.split(" ")[0] + " was the open man")) continue;
    n = n.replace(/^(Broken up|Contested|Tipped|Batted at the line): (.)/, (_, w, l) => l.toUpperCase());
    if (n) out.push(stop(n));
  }
  return out;
}

function answerOf(c) {
  const b = c.g.best;
  if (!b) return null;
  const worth = num(c.g.answerWorth) ? gradeText(c.g.answerWorth) : "";
  const one = (x, w) => ({
    who: String(x.label || ""),
    route: x.route ? String(x.route) : "",
    type: x.type ? cap(x.type) : "",
    at: num(x.t) ? sec(x.t, 2) : "",
    worth: w,
    hit: !!(c.ti && !c.ti.throwaway && x.id && c.ti.targetId === x.id),
  });
  const notes = [b.snapMoved, b.waited, b.called].map(clean).filter(Boolean).map(stop);
  const under = b.under ? clean(b.under) : "";
  if (b.none) return { title: "No good answer", under, calls: "", rows: b.id ? [one(b, "")] : [], lead: b.id ? "Best left" : "", notes: b.id ? notes : ["The answer key found no throw to study.", ...notes] };
  if (!b.simulated) return { title: b.openest ? "Most open" : "The read", under, calls: "", rows: [one(b, "")], lead: "", notes };
  const rows = [one(b, worth)];
  if (b.second) rows.push(one(b.second, num(b.second.worth) ? gradeText(b.second.worth) : ""));
  return { title: b.second ? "The answers" : "The answer", under, calls: b.calls ? cap(clean(b.calls)) : "", rows, lead: "", notes };
}

function timingSection(c, notes) {
  const stats = [];
  const rest = [];
  let verdict = timingOf(c);
  const t = c.g.timeToThrow;
  if (num(t) && t > 0) stats.push(stat("Release", sec(t, 2), verdict ? (verdict[1] === "good" ? "" : verdict[1]) : t < 2.5 ? "good" : t < 3 ? "warn" : "bad"));
  if (c.kind === "sack" && num(c.r.t)) stats.push(stat(c.r.blind ? "Blind side" : "Sacked at", sec(c.r.t, 2), "bad"));
  for (const n of notes) {
    let m;
    if ((m = /^(Late|A shade early): his moment was ([\d.]+) s and you pressed throw at ([\d.]+) s\.$/.exec(n))) {
      const [a, b] = [Number(m[2]), Number(m[3])];
      stats.push(stat("His moment", sec(a, 2)), stat("You pressed", sec(b, 2)));
      if (m[1] === "Late" && b > a) stats.push(stat("Late by", sec(b - a, 2), "warn"));
    } else if ((m = /^Early: his moment was ([\d.]+) s\.$/.exec(n))) stats.push(stat("His moment", sec(Number(m[1]), 2)));
    else if ((m = /^Late: released at [\d.]+ s, ([\d.]+) s after the last beat\. (.*)$/.exec(n))) {
      stats.push(stat("Past last beat", sec(Number(m[1]), 2), "warn"));
      rest.push(m[2]);
    } else rest.push(verdict ? n.replace(/^(Anticipation|Rhythm): (.)/, (_, w, c) => c.toUpperCase()) : n);
  }
  if (c.throw && !c.moving && c.row && num(c.row.idealT) && !stats.some((x) => x.label === "His moment")) stats.push(stat("His moment", sec(c.row.idealT, 2)));
  if (c.kind === "sack" && c.g.best && num(c.g.best.t)) stats.push(stat(`${c.g.best.label}'s moment`, sec(c.g.best.t, 2)));
  if (!stats.length && !rest.length) return null;
  return { id: "timing", title: "Timing", verdict: verdict && { text: verdict[0], tone: verdict[1] }, stats, notes: rest };
}

function protectionSection(c, notes) {
  const s = c.s;
  const rv = s.protectionReview;
  if (s.drop && s.drop.run) return null;
  if (!rv) return notes.length ? { id: "protection", title: "Protection", verdict: null, stats: [], notes } : null;
  const free = rv.free || [];
  const sack = c.kind === "sack";
  const by = manOf(s, c.r.by);
  const twist = sack && !!(s.stunt && !s.stunt.passed) && (!by || !!(by.rush && by.rush.loop));
  const verdict = free.length ? { text: `${free.length} free`, tone: "bad" } : twist ? { text: "Twist got home", tone: "warn" } : sack ? { text: "Beaten", tone: "warn" } : { text: "Held", tone: "good" };
  const stats = [stat("Rushers", rv.rushers), stat("Mike", jersey(s, rv.mikeId) || "–"), stat("Slide", slideWord(rv.slide)), stat("Call", rv.changed ? "Yours" : "Center's")];
  const out = [];
  const hot = notes.some((n) => /yours: the ball has to be out hot/.test(n));
  const looped = notes.some((n) => /twist and the line/.test(n));
  for (let n of notes) {
    n = n.replace(/^Sacked at [\d.]+ s\. /, "");
    if (looped) n = n.replace(/^The end looped inside on a twist\. G/, "Against a twist, g");
    if (hot && /^A rusher came free: that one is yours\./.test(n)) continue;
    if (/^A rusher came free: that one is yours\./.test(n)) n = "That one is yours: throw hot to the flame route.";
    if (/^Max protect against a real blitz/.test(n) && free.length) n = "Max protect against a real blitz.";
    if (sack && /^Max protect against a real blitz/.test(n)) n = "Max protect against a real blitz: everyone accounted for.";
    out.push(n);
  }
  if (free.length && !out.some((n) => /came free/.test(n))) {
    const said = `${listOf(free.map((id) => jersey(s, id)).filter(Boolean)) || "A rusher"} came free.`;
    if (out[0] && /^That one is yours/.test(out[0])) out[0] = `${said} ${out[0]}`;
    else out.unshift(said);
  }
  if (!free.length && sack && !twist) out.unshift("Every rusher was accounted for, but the rush still got home.");
  if (!free.length && twist && !out.some((n) => /twist/.test(n))) out.unshift("An inside twist got home.");
  return { id: "protection", title: "Protection", verdict, stats, notes: out, urgent: free.length > 0 || c.checks.presnap < 0 };
}

const READ_WORD = { B: "Answer", A: "Sound", T: "Trap", L: "Best left" };
const readTag = (r) => READ_WORD[r.grade] || (r.int >= 0.3 ? "Risky" : "Worth less");

function readsSection(c) {
  const ti = c.ti;
  const thrown = ti && !ti.throwaway ? ti.targetId : null;
  const film =
    c.g.film ||
    (ti && ti.readSnapshot
      ? ti.readSnapshot
          .filter((x) => x.readNum)
          .sort((a, b) => a.readNum - b.readNum)
          .map((x) => ({ id: x.id, label: x.label, thrown: x.id === ti.targetId, ...filmRead(x.open, x.depth) }))
      : []);
  const open = new Map(film.map((f) => [f.id, { word: f.word, fill: Math.max(0, Math.min(1, f.fill || 0)) }]));
  const key = Array.isArray(c.g.everyThrow) ? c.g.everyThrow : [];
  const rows = key.map((r) => ({
    who: String(r.label || ""),
    route: r.route ? String(r.route) : "",
    tag: readTag(r),
    tone: r.grade === "B" ? "good" : r.grade === "T" || (!READ_WORD[r.grade] && r.int >= 0.3) ? "bad" : "",
    thrown: !!thrown && r.id === thrown,
    open: open.get(r.id) || null,
    odds: [pct(r.comp), pct(r.succ ?? r.conv), num(r.ypa) ? String(Math.round(r.ypa) || 0) : "–", pct(r.int), num(r.idealT) ? `${r.idealT.toFixed(1)}s` : "–"],
  }));
  for (const f of film) {
    if (key.some((r) => r.id === f.id)) continue;
    const p = manOf(c.s, f.id);
    rows.push({ who: String(f.label || ""), route: p && p.route && p.route.name ? p.route.name : "", tag: "", tone: "", thrown: !!f.thrown, open: open.get(f.id), odds: null });
  }
  if (!rows.length) return null;
  return { id: "reads", title: "Reads", rows, hasOdds: key.length > 0, hasOpen: film.length > 0, columns: ["Catch", "Success", "Yds", "Pick", "When"] };
}

function defenseSection(c, entry, notes) {
  const g = c.g;
  if (!g.coverage) return null;
  const stats = [];
  if (g.disguised) stats.push(stat("Showed", shellLabel(g.shown), "warn"));
  const rest = [];
  for (const n of notes) {
    const m = /^(\d+) in the box against (\d+) blockers\.$/.exec(n);
    if (m) stats.push(stat("In the box", m[1]), stat("Blockers", m[2]));
    else rest.push(n);
  }
  return { id: "defense", title: "Defense", name: clean(g.coverage), disguised: !!g.disguised, stats, text: blurbFor(g.coverageBlurb, rushOf(c.s)), key: clean(entry.keyLine), notes: rest };
}

function basisOf(c, reason) {
  for (const n of c.g.notes || []) {
    const m = /^Graded on the decision \((\d+)% pick risk/.exec(n || "");
    if (m) return `Graded on the decision (${m[1]}% pick risk), not the bounce.`;
  }
  if (!reason.tag || c.kind === "sack") return "";
  if (reason.id === "clock") return "Graded on what the play did to the clock.";
  return c.throw ? "Graded on your read and timing, not where the ball ended up." : "Graded on your decision, not the yards.";
}

// The breakdown, most important first: { play, grade, sections }. The
// decision keeps the grade's whole reason when the slab had to cut it.
export function breakdownOf(s, entry, { eyes = null } = {}) {
  const c = facts(s, entry);
  const reason = reasonOf(s, entry);
  const home = { decision: [], timing: [], protection: [], defense: [], notes: [] };
  let onSchedule = false;
  for (const raw of c.g.notes || []) {
    const n = clean(raw);
    if (!n) continue;
    if (/^On schedule: /.test(n)) onSchedule = true;
    const h = homeOf(n);
    if (h !== "drop" && !home[h].includes(n)) home[h].push(n);
  }
  const d = decisionOf(c);
  const stats = [];
  const answer = answerOf(c);
  // Thrown to the answer, the answer's own row says so.
  if (c.throw && c.who) {
    const p = manOf(s, c.ti.targetId);
    const route = (p && p.route && p.route.name) || (c.row && c.row.route) || "";
    if (!(answer && answer.rows.some((x) => x.hit && x.route.toLowerCase() === String(route).toLowerCase()))) {
      stats.push(stat("Threw to", c.who));
      if (route) stats.push(stat("Route", route));
    }
  }
  if (onSchedule) stats.push(stat("Gain", "On schedule", "good"));
  const decision = {
    id: "decision",
    title: "Decision",
    verdict: d && { text: d[0], tone: d[1] },
    why: reason.full !== reason.text ? reason.full : "",
    basis: basisOf(c, reason),
    stats,
    answer,
    eyes: eyes && eyes.card ? { kind: eyes.kind, good: !!eyes.good, text: clean(eyes.card) } : null,
    notes: decisionNotes(c, home.decision),
  };
  const timing = timingSection(c, home.timing);
  const prot = protectionSection(c, home.protection);
  const reads = readsSection(c);
  const defense = defenseSection(c, entry, home.defense);
  const notes = home.notes.length ? { id: "notes", title: "Notes", notes: home.notes } : null;
  const timingFirst = timing && timing.verdict && (timing.verdict.tone === "warn" || timing.verdict.tone === "bad") && (!d || d[1] === "good");
  const order = timingFirst ? [timing, decision] : [decision, timing];
  if (prot && prot.urgent) order.push(prot);
  order.push(reads, defense);
  if (prot && !prot.urgent) order.push(prot);
  order.push(notes);
  const empty = !decision.verdict && !decision.why && !decision.basis && !stats.length && !decision.answer && !decision.eyes && !decision.notes.length;
  return {
    play: clean(entry.concept || ""),
    grade: gradeOf(c.g),
    sections: order.filter((x) => x && !(x === decision && empty)),
  };
}

// --------------------------------------------------------------- teach tape

// A beat's caption as { title, head, text, aside }.
export function tapeCaption(beat, s, entry, eyes = null) {
  if (!beat) return null;
  const title = clean(beat.title);
  let text = clean(beat.text);
  let head = "";
  let aside = "";
  if (title === "Confirm") {
    const m = /^(.+?)( after the rotation)?\. (.+?) rules: (.+)$/.exec(text);
    const call = s && COVERAGES[s.coverageKey];
    if (m) {
      head = m[1] === "undefined" ? clean((entry && entry.grade && entry.grade.coverage) || (call && call.name) || "") : m[1];
      const fam = m[3] === "undefined" ? "" : m[3];
      const tags = [m[2] ? "After the rotation" : "", !fam || head.toLowerCase().includes(fam.toLowerCase()) ? "" : `${fam} rules`].filter(Boolean);
      aside = tags.join(" · ");
      text = call && call.blurb ? sentences(blurbFor(call.blurb, rushOf(s)))[0] || m[4] : m[4];
    } else text = text.replace(/ rules: ([^:]+): /, " rules. $1: ");
  } else if (title === "Release") {
    const m = /^Ball out at ([\d.]+) s(?: to (\S+?))?\.\s*(.*)$/.exec(text);
    if (m) {
      head = m[2] ? `${sec(Number(m[1]), 2)} to ${m[2]}` : sec(Number(m[1]), 2);
      text = m[3] || (s && s.throwInfo && s.throwInfo.throwaway ? "Thrown away." : "");
    }
    if (eyes && eyes.tape) text = `${text} ${clean(eyes.tape)}`.trim();
  } else if (title === "Catch point" && entry) {
    const o = outcomeOf(s, entry);
    head = o.yards ? `${o.title} ${o.yards}` : o.title;
    const r = resultOf(s, entry);
    if (isThrow(s, r) && r.kind === "complete") text = reasonOf(s, entry).text;
    else text = cap(text.replace(/^Picked\. /, "").replace(/^Picked by the (.+?)\. The ball went to his leverage\.$/, "The $1 had the leverage.").replace(/ ?Graded (as the read|the same caught or not)\.$/, "").replace(/^(Right read, on time|The best of what was left, on time)\. /, ""));
    if (!text) text = reasonOf(s, entry).text;
  } else if (title === "Pre-snap") {
    const m = /^They showed ([\w-]+)(, but it was a disguise)?\. (.*)$/.exec(text);
    if (m) {
      head = `${cap(m[1])} look`;
      aside = m[2] ? "Disguised" : "";
      text = m[3];
    }
  }
  return { title, head, text: stop(text), aside };
}

// ------------------------------------------------------------- the timeline

// Markers on the replay's timeline: [{ at (0..1), t, label, kind }].
export function timelineMarks(fp, duration, dt, s, entry) {
  if (!fp || !(duration > 0)) return [];
  const r = resultOf(s, entry) || {};
  const out = [];
  const put = (i, label, kind) => {
    if (!num(i)) return;
    const t = Math.min(duration, i * dt);
    out.push({ t, at: t / duration, label, kind });
  };
  put(fp.release, "Throw", "throw");
  if (r.kind === "int") put(fp.arrive, "Pick", "bad");
  else if (fp.caught || r.kind === "complete") put(fp.arrive, "Catch", "good");
  else put(fp.arrive, r.why === "dropped" ? "Drop" : r.why === "broken up" ? "Breakup" : r.why === "tipped" || r.why === "batted at the line" ? "Tip" : r.why === "contested" ? "Breakup" : "Lands", "miss");
  return out;
}

// What the play button offers: "pause" while the tape runs, "play" while it
// stands still, held on the last frame included.
export const transportState = (lt) => (!lt || lt.paused || lt.holding ? "play" : "pause");

export const clockOf = (t, dur) => `${Math.min(dur, Math.max(0, t)).toFixed(1)} / ${dur.toFixed(1)} s`;
