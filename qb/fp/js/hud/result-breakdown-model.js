// What the breakdown says about a finished play. Pure, like result-model.js.
import { tierOf, filmRead } from "../../../js/sim/grading.js";
import { shellLabel } from "../../../js/sim/defense.js";
import { LATE } from "../../../js/sim/read-ladder.js";
import { num, cap, stop, bare, pct, sec, gradeText, tidy, sentences, clean, manOf, jersey, listOf, routeName, slideWord } from "./result-words.js";
import { gradeOf, facts, readWord, WORTH, PICK_RISK, reasoned } from "./result-model.js";
import { screenNotes, screenSection } from "./screen-card-model.js";
import { tighten, tightenBlurb, gradedDepth, depthWords, saidAlready } from "./breakdown-words.js";
import { isUnstudied, pressedAt, otherCatchNote, isShovel } from "./result-facts.js";
import { later } from "../../../js/app/play-moment.js";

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
  if (k.verdict === "late") return k.keeps || k.lateBy <= LATE ? ["A hair late", ""] : ["Late", k.lateBy > 0.8 && !(c.play > -1) ? "bad" : "warn"];
  if (TIMING[k.verdict]) return TIMING[k.verdict];
  if (k.timing === "late") return k.lateBy > LATE ? ["Late", "warn"] : ["On time", "good"];
  // A throw with no key is charged for lateness alone; the grade calls the rest on time.
  if (k.timing === "early" && /, on time\b/.test(c.g.why || "")) return ["On time", "good"];
  return k.timing === "early" ? ["Early", "warn"] : ["On time", "good"];
}

function decisionOf(c) {
  const why = c.g.why || "";
  // The key has no verdict on a throw it didn't study.
  if (isUnstudied(c.g)) return null;
  if (c.throw && c.checks.decision !== "right" && c.checks.decision !== "sound" && sentences(why).some((x) => WORTH.test(bare(x)))) {
    const w = readWord(c, false);
    if (w) return w === "Best left" ? [w, ""] : DECISION[w === "Right read" ? "right" : "sound"];
  }
  if (c.throw && DECISION[c.checks.decision]) {
    if (c.g.best && c.g.best.none && c.checks.decision === "sound") return ["Best left", ""];
    return DECISION[c.checks.decision];
  }
  // (Off a throw the slab's reason is the verdict, word for word.)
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

export function rushOf(s) {
  const rv = s && s.protectionReview;
  if (rv && num(rv.rushers)) return { rushers: rv.rushers, free: (rv.free || []).length };
  if (s && Array.isArray(s.rushers) && s.rushers.length) return { rushers: s.rushers.length, free: s.protection && s.protection.free ? s.protection.free.length : 0 };
  return null;
}

const stat = (label, value, tone = "") => ({ label, value: String(value), tone });

function decisionNotes(c, notes, reason, covers) {
  const out = [];
  const why = c.g.why || "";
  const said = reason.text;
  const b = c.g.best;
  for (let n of notes) {
    let m;
    if ((m = /^On schedule: /.exec(n))) continue;
    if (/^Graded on the decision/.test(n)) continue;
    // What the slab's line has already told.
    if (covers && covers.test(n)) {
      n = /Move him with your eyes\.$/.test(n) ? "Move the underneath defender with your eyes." : "";
      if (!n) continue;
    }
    if (/right read/i.test(said)) n = n.replace(/^Right read(?: on the (?:RPO|shovel))?: /, "");
    if ((m = /^(?:Audible|Kill call) paid off: (.+)$/.exec(n)) && /pre-snap call beat the look/.test(said)) n = m[1];
    if ((m = /^Short of the sticks on \w+ down\.\s*(.*)$/.exec(n)) && /short of the sticks/.test(said)) {
      n = m[1];
      if (!n) continue;
    }
    if (/Left a clean pocket too soon/.test(said)) n = n.replace(/^You left a clean pocket at ([\d.]+ s): the nearest/, "You left at $1; the nearest");
    if (/^That was the trap: /.test(n) && /trap/i.test(said)) n = n.replace(/^That was the trap: /, "");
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
    if (n === "The ball wasn't catchable." && c.r.why === "uncatchable") continue;
    if (n === "Was there really nothing?" && (/was the answer/.test(c.g.why || "") || c.g.best)) continue;
    n = n.replace(/^Picked\. /, "").replace(/^Picked by the (.+?)\. The ball went to his leverage\.$/, (_, d) => `The ${d} had the leverage.`);
    if (/^He ran you down outside the pocket\./.test(n) && /Run down outside the pocket/.test(c.g.why || "")) n = n.replace(/^He ran you down outside the pocket\. /, "");
    if (/^Threw it away( with time| once the rush closed| outside the pocket)?\.$/.test(n)) continue;
    if (/^Escaped a clean pocket and threw it away\.$/.test(n)) continue;
    if (c.feet) {
      // (Charged for running in a clean pocket: no word of pressure beside it.)
      if (c.feet.fault === "hard" && /^Hot throw against pressure/.test(n)) continue;
      n = n.replace(/^You ran toward the defense from a clean pocket\. /, "");
      if (/Cut the drop/.test(said)) n = n.replace(/^You broke off your drop early\. /, "");
      if (/^Escaped pressure, then was run down/.test(why)) n = n.replace(/^He ran you down outside the pocket\. /, "");
      if ((m = /^You covered \d+ yards wandering in the pocket\. (.*)$/.exec(n)) && /Wandered/.test(said)) n = m[1];
      if (/^You gave ground in the pocket\. /.test(n) && /Drifted/.test(said)) n = n.replace(/^You gave ground in the pocket\. /, "");
    }
    n = n.replace(/^Threw it away with time\. /, "").replace(/^Smart throwaway( outside the pocket)?\. /, "");
    if (/^No good answer was there, so you took off/.test(n) && /No good answer/.test(c.g.why || "")) continue;
    if ((m = /^(\S+) was the open man at release\.$/.exec(n)) && (why.includes(`${m[1]} was the open man`) || (b && b.openest && String(b.label) === m[1]))) continue;
    n = n.replace(/^(Broken up|Contested|Tipped|Batted at the line): (.)/, (_, w, l) => l.toUpperCase());
    n = tighten(stop(n));
    if (n && !out.includes(n)) out.push(n);
  }
  return out;
}

function answerOf(c) {
  const b = c.g.best;
  if (!b) return null;
  const worth = num(c.g.answerWorth) ? gradeText(c.g.answerWorth) : "";
  const one = (x, w) => ({
    id: x.id || "",
    who: String(x.label || ""),
    route: routeName(x.route),
    type: x.type ? (isShovel(c.s, x.id) ? "Shovel" : cap(x.type)) : "",
    at: num(x.t) ? sec(x.t, 2) : "",
    worth: w,
    tier: w ? tierOf(Number(w)) : "",
    hit: !!(c.ti && !c.ti.throwaway && x.id && c.ti.targetId === x.id),
  });
  const notes = [b.snapMoved, b.waited, b.called].map(clean).filter(Boolean).map(stop);
  const under = b.under ? clean(b.under) : "";
  if (b.none) return { title: "No good answer", under, calls: "", rows: b.id ? [one(b, "")] : [], lead: b.id ? "Best left" : "", notes: b.id ? notes : ["The answer key found no throw to study.", ...notes] };
  if (!b.simulated) return { title: b.openest ? "Most open" : "The read", under, calls: "", rows: [one(b, "")], lead: "", notes };
  const rows = [one(b, worth)];
  if (b.second) rows.push({ ...one(b.second, num(b.second.worth) ? gradeText(b.second.worth) : ""), ...(b.second.twin ? { twin: true } : null) });
  return { title: b.second ? "The answers" : "The answer", under, calls: b.calls ? cap(clean(b.calls)) : "", rows, lead: "", notes };
}

const FEET_WAY = { flow: "On the run", across: "Across body", back: "Retreating" };
// His feet under free scrambling: how he threw, and when he chose to leave.
function feetStats(c) {
  const k = c.feet;
  const out = [];
  if (k.fault === "short" && num(k.cutAt)) out.push({ ...stat("Broke off", sec(k.cutAt, 2), "warn"), hint: "When you broke off your drop, short of its depth" });
  else if (k.inside && num(k.leftAt)) out.push({ ...stat("Escaped", sec(k.leftAt, 2)), hint: "When you moved away from the rush in the pocket" });
  else if (k.off && num(k.leftAt)) out.push({ ...stat("Took off", sec(k.leftAt, 2), k.fault === "left" ? "warn" : ""), hint: k.pressed ? "When you took off, with the rush coming" : "When you took off from a clean pocket" });
  if (c.throw && k.gait === "run" && FEET_WAY[k.way]) out.push({ ...stat("Your feet", FEET_WAY[k.way], !k.boot && (k.way !== "flow" || k.fault === "hard") ? "warn" : ""), hint: "Throwing on the run costs accuracy, more so across your body or retreating" });
  return out;
}

// When he was sacked: the moment the grade names, or contact.
function sackedAt(c) {
  if (!c.s.tackle) return c.r.t;
  for (const n of c.g.notes || []) {
    const m = /^Sacked (?:from the blind side )?at ([\d.]+) s\./.exec(n || "");
    if (m) return Number(m[1]);
  }
  return c.s.tackle.t0;
}

function timingSection(c, notes) {
  const stats = [];
  const rest = [];
  let verdict = timingOf(c);
  const t = c.g.timeToThrow;
  if (num(t) && t > 0) stats.push(stat("Release", sec(t, 2), verdict ? (verdict[1] === "good" ? "" : verdict[1]) : t < later(c.s, 2.5) ? "good" : t < later(c.s, 3) ? "warn" : "bad"));
  const released = stats[0];
  // The press is what the moment is measured against, so it stands beside
  // the moment in place of the release.
  const showPress = (at) => {
    if (released) Object.assign(released, { label: "You pressed", value: sec(at, 2) });
    else stats.push(stat("You pressed", sec(at, 2)));
  };
  if (c.kind === "sack" && num(c.r.t)) stats.push(stat(c.r.blind ? "Blind side" : "Sacked at", sec(sackedAt(c), 2), "bad"));
  for (const n of notes) {
    let m;
    if ((m = /^(Late|A shade early): his moment was ([\d.]+) s and you pressed throw at ([\d.]+) s\.$/.exec(n))) {
      const [a, b] = [Number(m[2]), Number(m[3])];
      showPress(b);
      stats.unshift(stat("His moment", sec(a, 2)));
      if (m[1] === "Late" && b > a) stats.push(stat("Late by", sec(b - a, 2), "warn"));
    } else if ((m = /^Early: his moment was ([\d.]+) s\.$/.exec(n))) stats.unshift(stat("His moment", sec(Number(m[1]), 2)));
    else if ((m = /^Late: released at [\d.]+ s, ([\d.]+) s after the last beat\. (.*)$/.exec(n))) {
      stats.push(stat("Past last beat", sec(Number(m[1]), 2), "warn"));
      rest.push(m[2]);
    } else if (/^Rhythm: /.test(n) && verdict && verdict[1] === "good") verdict = ["On the beat", "good"];
    else rest.push(verdict ? n.replace(/^(Anticipation|Rhythm): (.)/, (_, w, c) => c.toUpperCase()) : n);
  }
  if (c.throw && !c.moving && c.row && num(c.row.idealT) && !stats.some((x) => x.label === "His moment")) stats.unshift(stat("His moment", sec(c.row.idealT, 2)));
  const at = pressedAt(c.ti);
  if (at !== null && stats.some((x) => x.label === "His moment") && !stats.some((x) => x.label === "You pressed")) showPress(at);
  if (c.feet) stats.push(...feetStats(c));
  if (!stats.length && !rest.length) return null;
  return { id: "timing", title: "Timing", verdict: verdict && { text: verdict[0], tone: verdict[1] }, stats, notes: rest.map(tighten) };
}

// Protection advice worth seeing beside the decision even when no rusher
// came free and no call was missed. Praise and bare facts stay behind.
const ADVICE = /\btwist\b|didn't pass it off|^Max protect against a sim pressure|throw hot to the flame route|before the snap to buy time/i;
function adviceOf(notes) {
  const out = notes.filter((n) => ADVICE.test(n));
  // Under "Twist got home" the way out is enough.
  return out.some((n) => /^Against a twist/.test(n)) ? out.filter((n) => !/didn't pass it off/.test(n)) : out;
}

function protectionSection(c, notes) {
  const s = c.s;
  const rv = s.protectionReview;
  if (s.drop && s.drop.run) return null;
  if (!rv) return notes.length ? { id: "protection", title: "Protection", verdict: null, stats: [], notes, advice: adviceOf(notes) } : null;
  const free = rv.free || [];
  const sack = c.kind === "sack";
  const by = manOf(s, c.r.by);
  const twist = sack && !!(s.stunt && !s.stunt.passed) && (!by || !!(by.rush && by.rush.loop));
  const own = sack && !!(c.feet && (c.feet.fault === "into" || c.feet.fault === "left" || c.feet.fault === "short"));
  const verdict = free.length ? { text: `${free.length} free`, tone: "bad" } : twist ? { text: "Twist got home", tone: "warn" } : own ? null : sack ? { text: "Beaten", tone: "warn" } : { text: "Held", tone: "good" };
  const stats = [stat("Rushers", rv.rushers), stat("Mike", jersey(s, rv.mikeId) || "–"), stat("Slide", slideWord(rv.slide)), stat("Call", rv.changed ? "Yours" : "Center's")];
  const out = [];
  if (free.length && num(rv.blockers) && notes.some((n) => /rushed against \d+ blockers/.test(n))) stats.splice(1, 0, stat("Blockers", rv.blockers));
  const hot = notes.some((n) => /yours: the ball has to be out hot/.test(n));
  const looped = notes.some((n) => /twist and the line/.test(n));
  for (let n of notes) {
    n = n.replace(/^Sacked at [\d.]+ s\. /, "");
    // The counts stand in the figures above.
    n = n.replace(/ came free: \d+ rushed against \d+ blockers\.$/, " came free.").replace(/ came free: \d+ rushed against \d+ blockers, and no call/, " came free and no call");
    n = n.replace(/ came free\. The line had the four down linemen and [^;]+; nobody had (?:him|them)\./, " came free.").replace(", which puts the back on his side,", "");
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
  if (!free.length && sack && !twist && !own) out.unshift("All accounted for, but the rush still got home.");
  if (!free.length && twist && !out.some((n) => /twist/.test(n))) out.unshift("An inside twist got home.");
  const said = out.map(tighten);
  return { id: "protection", title: "Protection", verdict, stats, notes: said, urgent: free.length > 0 || c.checks.presnap < 0, advice: adviceOf(said) };
}

const READ_WORD = { B: "Answer", A: "Sound", T: "Trap", L: "Best left" };
// A read with no tag is one worth less; its odds say how much.
const readTag = (r) => READ_WORD[r.grade] || (r.int >= 0.3 ? "Risky" : "");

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
    id: r.id,
    who: String(r.label || ""),
    route: routeName(r.route),
    tag: readTag(r),
    tone: r.grade === "B" ? "good" : r.grade === "T" || (!READ_WORD[r.grade] && r.int >= 0.3) ? "bad" : "",
    thrown: !!thrown && r.id === thrown,
    open: open.get(r.id) || null,
    odds: [pct(r.comp), pct(r.succ ?? r.conv), num(r.ypa) ? String(Math.round(r.ypa) || 0) : "–", pct(r.int), num(r.idealT) ? `${r.idealT.toFixed(2)}s` : "–"],
  }));
  for (const f of film) {
    if (key.some((r) => r.id === f.id)) continue;
    const p = manOf(c.s, f.id);
    rows.push({ id: f.id, who: String(f.label || ""), route: routeName(p && p.route && p.route.name), tag: "", tone: "", thrown: !!f.thrown, open: open.get(f.id), odds: null });
  }
  // The man thrown to is always in the table, studied or not.
  if (rows.length && thrown && c.throw && c.who && !rows.some((r) => r.id === thrown)) {
    const p = manOf(c.s, thrown);
    rows.push({ id: thrown, who: c.who, route: routeName(p && p.route && p.route.name), tag: "", tone: "", thrown: true, open: null, odds: null });
  }
  if (!rows.length) return null;
  return { id: "reads", title: "Reads", rows, hasOdds: key.length > 0, hasOpen: film.length > 0, columns: ["Catch", "Success", "Yds/att", "Pick", "When"] };
}

// The answer leads the table of reads, so no man is listed twice. False
// when the table can't hold it.
function foldAnswer(a, reads) {
  if (!a || !reads || !a.rows.length) return false;
  const at = a.rows.map((x) => reads.rows.find((r) => r.id === x.id && (!x.route || !r.route || r.route.toLowerCase() === x.route.toLowerCase())));
  if (at.some((r) => !r)) return false;
  a.rows.forEach((x, i) => {
    const r = at[i];
    r.route = r.route || x.route;
    r.tag = a.lead || (i && !x.twin ? "Second" : a.title === "Most open" ? "Most open" : a.title === "The read" ? "The read" : "Answer");
    r.tone = a.lead ? "" : "good";
    r.lead = true;
    r.type = x.type;
    r.worth = x.worth;
    r.tier = x.tier;
    if (x.at) {
      if (r.odds) r.odds[4] = x.at.replace(" ", "");
      else r.at = x.at;
    }
  });
  reads.rows = [...at, ...reads.rows.filter((r) => !r.lead)];
  reads.notes = a.notes;
  reads.under = a.under ? `${a.title} ${a.under}` : "";
  reads.calls = a.calls;
  return true;
}

function defenseSection(c, entry, notes) {
  const g = c.g;
  if (!g.coverage) return null;
  const stats = [];
  if (g.disguised) stats.push(stat("Showed", shellLabel(g.shown), "warn"));
  const rest = [];
  for (const n of notes) {
    const m = /^(\d+) in the box against (\d+) blockers\.$/.exec(n);
    if (m && !(g.why || "").includes(`${m[1]} in the box against ${m[2]} blockers`)) stats.push(stat("In the box", m[1]), stat("Blockers", m[2]));
    else if (m) continue;
    else rest.push(n);
  }
  return { id: "defense", title: "Defense", name: clean(g.coverage), disguised: !!g.disguised, stats, text: tightenBlurb(blurbFor(g.coverageBlurb, rushOf(c.s))), key: cap(clean(entry.keyLine).replace(/^The key was /, "")), notes: rest };
}

// The slab carries this line wherever it has one.
function basisOf(c, reason) {
  if (reason.link) return "";
  for (const n of c.g.notes || []) {
    const m = PICK_RISK.exec(n || "");
    if (m) return `Graded on the decision (${m[1]}% pick risk), not the bounce.`;
  }
  return "";
}

// The breakdown, most important first: { play, grade, sections }. The
// decision keeps the grade's whole reason when the slab had to cut it.
export function breakdownOf(s, entry, { eyes = null, mode = "", over = null } = {}) {
  const c = facts(s, entry);
  const { reason, covers } = reasoned(s, entry, { mode, over });
  const screen = screenSection(s, entry, reason, { mode, over });
  const told = screen ? screenNotes(s, entry) : null;
  const home = { decision: [], timing: [], protection: [], defense: [], notes: [] };
  let onSchedule = false;
  for (const raw of c.g.notes || []) {
    const n = clean(raw);
    if (!n || (told && told(n))) continue;
    if (/^On schedule: /.test(n)) onSchedule = true;
    const h = homeOf(n);
    if (h !== "drop" && !home[h].includes(n)) home[h].push(n);
  }
  // The audible's code and what it beat are one line.
  const code = home.notes.findIndex((n) => /^"[^"]+" was the check to /.test(n));
  const paid = home.decision.findIndex((n) => /^Audible paid off: /.test(n));
  if (code >= 0 && paid >= 0) {
    home.decision[paid] = home.decision[paid].replace(/^Audible paid off: (.+) beats /, `Audible paid off: $1 (${/^"[^"]+"/.exec(home.notes[code])[0]}) beats `);
    home.notes.splice(code, 1);
  }
  let d = decisionOf(c);
  // (A throw that risked a flag earns no praise for the read.)
  if (screen && d && d[1] === "good") d = null;
  if (screen) onSchedule = false;
  // (Marked down for leaving a clean pocket or holding it: no praise heads that.)
  if (d && d[1] === "good" && c.feet && (c.feet.fault === "left" || (c.feet.fault === "held" && c.moving)) && c.play < 0) d = null;
  const stats = [];
  const answer = answerOf(c);
  const reads = readsSection(c);
  // The slab names the man thrown to; the answer's row or the reads name his route.
  if (c.throw && c.who) {
    const p = manOf(s, c.ti.targetId);
    const route = routeName((p && p.route && p.route.name) || (c.row && c.row.route));
    const same = (x) => x.route.toLowerCase() === route.toLowerCase();
    const told = (answer && answer.rows.some((x) => x.hit && same(x))) || (reads && reads.rows.some((x) => x.thrown && same(x)));
    if (route && !told) stats.push(stat("Your route", route));
  }
  // A verdict the slab has just said in the same words stays on the slab.
  const fresh = (v) => (v && !saidAlready(v[0], reason.text) ? { text: v[0], tone: v[1] } : null);
  const folded = foldAnswer(answer, reads);
  const depth = gradedDepth(c, reason.full);
  if (depth) {
    stats.push({ ...stat("Typical depth", `${depth.graded} yd`), hint: "The grade uses the depth this read typically has" });
    if (depth.caught !== null) stats.push({ ...stat("Caught at", `${depth.caught} yd`), hint: "Where this catch was made" });
  }
  const decision = {
    id: "decision",
    title: "Decision",
    verdict: fresh(d),
    schedule: onSchedule ? "On schedule" : "",
    why: depthWords(reason.full.slice(reason.text.length).trim(), depth),
    basis: basisOf(c, reason),
    stats,
    answer: folded ? null : answer,
    eyes: eyes && eyes.card ? { kind: eyes.kind, good: !!eyes.good, text: clean(eyes.card) } : null,
    notes: decisionNotes(c, home.decision, reason, covers),
  };
  const stray = otherCatchNote(s, c.r);
  if (stray) decision.notes.unshift(stray);
  let timing = timingSection(c, home.timing);
  const prot = protectionSection(c, home.protection);
  const defense = defenseSection(c, entry, home.defense);
  // A stray note or two rides with the decision.
  home.notes = home.notes.map(tighten);
  if (home.notes.length && home.notes.length < 3) decision.notes.push(...home.notes.splice(0).filter((n) => !decision.notes.includes(n)));
  const notes = home.notes.length ? { id: "notes", title: "Notes", notes: home.notes } : null;
  const timingFirst = !!(timing && timing.verdict && (timing.verdict.tone === "warn" || timing.verdict.tone === "bad") && (!d || d[1] === "good"));
  if (timing) {
    if (timing.verdict && !fresh([timing.verdict.text])) timing.verdict = null;
    // Timing rides with the decision unless the two together grow long.
    const light = !decision.answer && !decision.eyes && decision.notes.length + timing.notes.length + (decision.why ? 1 : 0) <= 2;
    if ((timing.stats.length === 1 && !timing.notes.length) || (light && (decision.why || decision.basis || stats.length || decision.notes.length))) {
      stats.push(...timing.stats);
      decision.notes = timingFirst ? [...timing.notes, ...decision.notes] : [...decision.notes, ...timing.notes];
      decision.timing = timing.verdict;
      timing = null;
    }
  }
  let empty = !decision.why && !decision.basis && !stats.length && !decision.answer && !decision.eyes && !decision.notes.length;
  if (empty && reads) {
    reads.verdict = decision.verdict;
    reads.schedule = decision.schedule;
  } else if (empty) empty = !decision.verdict && !decision.schedule;
  const order = timingFirst ? [timing, decision] : [decision, timing];
  if (screen) order.unshift(screen);
  if (prot && prot.urgent) order.push(prot);
  order.push(reads, defense);
  if (prot && !prot.urgent) order.push(prot);
  order.push(notes);
  return {
    play: clean(entry.concept || ""),
    grade: gradeOf(c.g),
    sections: order.filter((x) => x && !(x === decision && empty)),
  };
}
