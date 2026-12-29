// The words on the film card for what the man with the ball saw and did about it.
const NTH = ["first", "second", "third", "fourth", "fifth"];
const capital = (text) => text.charAt(0).toUpperCase() + text.slice(1);

export function whyHeThrew(why, sep) {
  const nth = /^read(\d+)$/.exec(why)?.[1];
  if (nth) return `his ${NTH[nth - 1] || `number ${nth}`} read`;
  return { hot: "a quick throw against a free rusher", pressure: "hurried by the rush", checkdown: "his checkdown", lateRead: "late, after his reads were covered", lateForced: "late, and forced" }[why] || (sep < 1.5 ? "with a man close by" : "an open man");
}

// What became of a pass that nobody caught, as in "Incomplete, broken up by NB".
export function whyIncomplete({ why, by }, run) {
  if (!why) return "Incomplete";
  const d = by && run.byId[by];
  return `Incomplete, ${why}${d && !why.includes(" by ") ? ` by ${d.role}` : ""}`;
}

// Why the throw behind a run went nowhere.
const NO_THROW = {
  rushed: (by) => `${by} was on him`,
  covered: (by, to) => `${by} had ${to} covered`,
  lane: (by, to) => `${by} was between him and ${to}`,
  under: (by, to) => `${by} was waiting where the ball to ${to} would come down`,
  sideline: (by, to) => `${to} was running out of room`,
  late: (by, to) => `${to} wasn't open in time`,
};

// Why he kept a ball he meant to give up.
const NOT_THERE = {
  covered: (to, by) => `${by} had ${to} covered`,
  ahead: (to) => `${to} was ahead of him, so the pitch would have gone forward`,
  inside: (to) => `${to} had not got outside him yet`,
  far: (to) => `${to} was too far away`,
  missed: (to) => `${to} was not there for it`,
};

// The choices the man with the ball made, each with the defender he read, what
// that man did, and why he then did what he did.
// `name` is what a defender is called.
export function whatHeSaw(run, res, name = (role) => role) {
  const { way } = run;
  if (!way) return [];
  const lines = [];
  way.log.forEach(({ from, fromId, to, kind, why, by: who, read }, i, log) => {
    const by = who && name(who);
    if (kind === "throwaway" || kind === "run") lines.push(["Throw", `${capital(NO_THROW[why](by, to))}, so ${from} ${kind === "run" ? "ran with it" : "threw it away"}`]);
    const because = kind !== "keep" || why === "read" ? "" : `, because ${NOT_THERE[why](to, by)}`;
    if (!read) {
      if (because) lines.push(["Pitch", `${from} kept it${because}`]);
      return;
    }
    const home = read.drops ? "staying back" : `staying with ${from}`;
    const looked = kind === "keep" && why === "read" ? `going for ${to}` : home;
    const took = { give: `went for ${to}`, keep: read.drops ? `didn't come up for ${to}` : `stayed with ${from}` }[read.took] || `waited between them but looked to be ${looked}`;
    const next = log[i + 1]?.fromId === fromId && log[i + 1].read ? log[i + 1] : null;
    const did = kind === "handoff" ? `handed it to ${to}` : kind === "pitch" ? `pitched it to ${to}` : next ? `pulled it and went on to ${next.to}` : run.throwInfo || log.some((e) => e.kind === "run") ? "pulled it to throw" : "kept it";
    const wrong = read.took === "give" ? kind === "handoff" || kind === "pitch" : read.took === "keep" && kind === "keep" && why === "read";
    lines.push(["Read", `${from} read ${name(read.role)}, who ${took}. ${from} ${did}${because}${wrong ? ". He read it wrong." : ""}`]);
  });
  if (res.td) return lines;
  const next = way.steps[way.cursor];
  const stopped = res.oob ? "went out of bounds" : "was brought down";
  if (next && !next.resolved && next.actor.id === res.carrierId) {
    if (way.caught) lines.push(["Lateral", `${next.actor.label} ${stopped} before ${next.to.label} got to him`]);
    else if (!way.late) lines.push(["Pitch", `${next.actor.label} ${stopped} before he could ${next.mode === "pitch" ? "pitch" : "hand"} it to ${next.to.label}`]);
  } else if (way.rpo?.from != null && res.carrierId === run.qb.id) lines.push(["Throw", `${run.qb.label} ${stopped} before he could throw`]);
  return lines;
}

// ---- the result as a broadcast would put it ------------------------------------

const DEFENDERS = {
  LE: "the left end", RE: "the right end", LDT: "the left tackle", RDT: "the right tackle",
  LCB: "the left corner", RCB: "the right corner", NB: "the nickel back", DIME: "the dime back",
  FS: "the free safety", SS: "the strong safety", MIKE: "the Mike", WILL: "the Will", SAM: "the Sam",
};
export const defenderName = (role) => DEFENDERS[role] || role;

const PERSONNEL = { base: "Base 4-3", nickel: "Nickel", dime: "Dime" };
const SHELLS = { 0: "no deep safety", 1: "one deep safety", 2: "two deep safeties" };
const THROWS = { bullet: "Bullet", touch: "Touch pass", lob: "Lob" };
const HEADLINES = { penalty: "Flag", int: "Intercepted", sack: "Sacked", incomplete: "Incomplete", complete: "Complete", run: "Run", scramble: "Scramble", fumble: "Fumble lost" };

const MISSES = {
  "thrown away": (qb) => `${qb} threw it away`,
  "out of bounds": (qb, to) => (to ? `The pass for ${to} went out of bounds` : "The pass went out of bounds"),
  overthrown: (qb, to) => (to ? `${qb} overthrew ${to}` : `${qb} overthrew his man`),
  uncatchable: (qb, to) => (to ? `Out of reach for ${to}` : "Out of reach"),
  contested: (qb, to) => (to ? `${to} couldn't come down with it in traffic` : "Contested at the catch"),
  dropped: (qb, to) => (to ? `${to} dropped it` : "Dropped"),
  "off target": (qb, to) => (to ? `${qb} missed ${to}` : `${qb} missed his man`),
};

// What became of an incompletion, with the men in it.
export function missWords(res, run) {
  const qb = run.qb?.label || "QB";
  const forward = /^Incomplete: (.+?)\.?$/.exec(res.note || "");
  if (forward) return forward[1];
  const to = run.throwInfo && !run.throwInfo.throwaway ? run.byId[run.throwInfo.targetId]?.label : null;
  const why = res.why || "";
  const d = res.by && run.byId[res.by];
  const how = why.startsWith("broken up") ? "broken up" : why === "tipped" || why === "batted" ? why : "";
  if (how) return `${capital(how)} by ${d ? defenderName(d.role) : "the defense"}${to && how !== "batted" ? `, meant for ${to}` : ""}`;
  return MISSES[why]?.(qb, to) || (to ? `The pass for ${to} fell incomplete` : "The pass fell incomplete");
}

const signed = (yards) => `${yards > 0 ? "+" : ""}${yards.toFixed(1)}`;

const STEPS = {
  handoff: (e) => `${e.from} hands to ${e.to}`,
  pitch: (e) => `${e.from} pitches to ${e.to}`,
  lateral: (e) => `${e.from} laterals to ${e.to}`,
  throw: (e) => `${e.from} throws to ${e.to}`,
  throwaway: (e) => `${e.from} throws it away`,
  keep: (e) => `${e.from} keeps it`,
  loose: (e) => (e.why === "tipped" ? "it is knocked loose" : `${e.to} can't hold on`),
  recovered: (e) => `${e.to} picks it up`,
};

// Who had the ball on the way in a play where it changed hands.
function storyOf(run, res, c) {
  const { way } = run;
  const note = res.note || "";
  if (!way || note.startsWith("SACKED")) return "";
  const last = way.log.at(-1);
  const ended = last?.kind === "recovered" && (res.kind === "fumble" || !res.carrierId || / falls on it for /.test(note));
  const log = (ended ? way.log.slice(0, -1) : way.log).filter((e, i, all) => STEPS[e.kind] && !(e.kind === "keep" && all[i + 1]?.fromId === e.fromId && STEPS[all[i + 1].kind]));
  if (!way.log.length && !way.pass) return "";
  if (!way.log.length && !res.carrierId) return "";
  let story = log.map((e) => STEPS[e.kind](e)).join(", ") || `${run.qb.label} keeps it`;
  if (ended) {
    if (res.kind === "fumble") return story;
    return res.carrierId ? `${story}. ${c} falls on it` : `${story} and rolls out of bounds. The offense keeps it`;
  }
  if (way.pass && !way.caught && way.ready && res.carrierId === run.qb.id) story += `, ${c} runs`;
  return res.oob ? `${story} out of bounds` : story;
}

function carryWords(res, run) {
  const note = res.note || "";
  const c = run.byId[res.carrierId]?.label;
  const qb = run.qb?.label || "QB";
  const d = res.by && run.byId[res.by];
  const by = d ? defenderName(d.role) : "";
  if (note.startsWith("Whistle")) return "The whistle blew";
  const story = storyOf(run, res, c);
  if (res.kind === "fumble") return `${story ? `${story}. ` : ""}${capital(by || "the defense")} recovered it`;
  if (res.kind === "sack") return `${story ? `${story}. ` : ""}${by ? `${capital(by)} got to ${c || qb}` : `${c || qb} went down behind the line`}`;
  let what = story;
  if (!what) {
    const who = c || "The ball carrier";
    if (res.kind === "complete") what = c ? `${qb} to ${c}` : `${qb} completed it`;
    else if (res.kind === "scramble") what = `${who} ${res.td ? "scrambles in" : "scrambles"}`;
    else what = `${who} ${res.td ? "runs it in" : "carries"}`;
    if (res.oob) what += " out of bounds";
  }
  if (by) what += `, tackled by ${by}`;
  else if (note.endsWith("and slides.")) what += " and slides";
  return what;
}

// The result in parts: `head` is the big word, `yards` the number beside it (empty
// when there is none to show), `detail` who did what, `tone` how it went.
export function resultWords(run, res = run.result) {
  if (!res) return { head: "Play over", yards: "", detail: "The play ended", tone: "", big: false };
  const yards = Number(res.yards) || 0;
  const lost = !!res.turnover || res.kind === "int" || res.kind === "fumble";
  const d = res.by && run.byId[res.by];
  let detail;
  if (res.kind === "penalty") detail = res.penalty?.rule || "Penalty";
  else if (res.kind === "incomplete") detail = missWords(res, run);
  else if (res.kind === "int") {
    const to = run.throwInfo && run.byId[run.throwInfo.targetId]?.label;
    detail = `Picked off by ${d ? defenderName(d.role) : "the defense"}${to ? `, meant for ${to}` : ""}`;
  } else detail = carryWords(res, run);
  const none = res.kind === "incomplete" || lost;
  return {
    head: res.td ? "Touchdown" : HEADLINES[res.kind] || "Play over",
    yards: none ? "" : res.td ? yards.toFixed(1) : signed(yards),
    detail,
    tone: res.kind === "penalty" ? "is-flag" : lost || res.kind === "sack" ? "is-bad" : res.td || yards >= 4 ? "is-good" : "",
    big: !!res.td || lost,
  };
}

// The lines of the film card under the result.
export function filmLines(run, res) {
  const lines = whatHeSaw(run, res, defenderName);
  if (run.throwInfo && !run.throwInfo.throwaway) {
    const { type, targetId, why, sep } = run.throwInfo;
    lines.push(["Throw", `${THROWS[type] || "Pass"} to ${run.byId[targetId]?.label || "a receiver"}, ${why === "rpo" ? "the RPO read" : whyHeThrew(why, sep)}, ${sep.toFixed(1)} yd from the nearest defender`]);
  }
  if (res.kind === "penalty" && res.penalty) lines.push(["Penalty", `${res.penalty.rule}, ${res.penalty.yards} yards. ${res.penalty.summary}`]);
  else if (run.ignoredFlags?.length) lines.push(["No flags", `Ignored in sandbox: ${[...new Set(run.ignoredFlags.map((f) => f.rule))].join(", ")}`]);
  const { coverageName, disguised, shownShell } = run.coverageReveal;
  lines.push(["Defense", `${coverageName}, ${PERSONNEL[run.defPersonnel] || run.defPersonnel}${disguised ? `. Showed ${SHELLS[shownShell] || "another look"} before the snap` : ""}`]);
  return lines;
}
