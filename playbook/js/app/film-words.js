// The words on the film card for what the man with the ball saw and did about it.
import { defenderLabel } from "../render/tokens.js";

const NTH = ["first", "second", "third", "fourth", "fifth"];

export function whyHeThrew(why, sep) {
  const nth = /^read(\d+)$/.exec(why)?.[1];
  if (nth) return `his ${NTH[nth - 1] || `number ${nth}`} read`;
  return { hot: "a quick throw against a free rusher", pressure: "hurried by the rush", checkdown: "his checkdown", lateRead: "late, after his reads were covered", lateForced: "late, and forced", rpo: "the RPO throw" }[why] || (sep < 1.5 ? "with a man close by" : "an open man");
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
export function whatHeSaw(run, res) {
  const { way } = run;
  if (!way) return [];
  const lines = [];
  way.log.forEach(({ from, fromId, to, kind, why, by, read }, i, log) => {
    if (kind === "throwaway" || kind === "run") lines.push(["Throw", `${NO_THROW[why](by, to)}, so ${from} ${kind === "run" ? "ran with it" : "threw it away"}`]);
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
    lines.push(["Read", `${from} read ${read.role}, who ${took}. ${from} ${did}${because}${wrong ? ". He read it wrong." : ""}`]);
  });
  const next = way.steps[way.cursor];
  if (next && !next.resolved && next.actor.id === res.carrierId) {
    if (way.caught) lines.push(["Lateral", `${next.actor.label} was brought down before ${next.to.label} got to him`]);
    else if (!way.late) lines.push(["Pitch", `${next.actor.label} was brought down before he could ${next.mode === "pitch" ? "pitch" : "hand"} it to ${next.to.label}`]);
  } else if (way.rpo?.from != null && res.carrierId === run.qb.id) lines.push(["Throw", `${run.qb.label} was brought down before he could throw`]);
  return lines;
}

const DEFENDERS = {
  LE: "left end", RE: "right end", LDT: "left defensive tackle", RDT: "right defensive tackle", LCB: "left corner", RCB: "right corner",
  NB: "nickel back", FS: "free safety", SS: "strong safety", MIKE: "Mike linebacker", WILL: "Will linebacker", SAM: "Sam linebacker", DIME: "dime back",
};

// A defender as the film names him, with the letters on his token.
export function defenderName(role) {
  return DEFENDERS[role] ? `the ${DEFENDERS[role]} (${defenderLabel(role)})` : role;
}

const ROLE_WORD = new RegExp(`(?<!\\()\\b(${Object.keys(DEFENDERS).join("|")})\\b`, "g");

// Puts plain defender names in place of the simulation's codes. An offensive
// man who happens to be called the same keeps his own label.
export function plainDefenders(text, run) {
  const own = new Set((run.offense || []).map((p) => p.label));
  const out = text.replace(ROLE_WORD, (role) => (own.has(role) ? role : defenderName(role)));
  return out.charAt(0).toUpperCase() + out.slice(1);
}

const secs = (t) => `${Math.max(0, t).toFixed(1)}s`;

// What the tape shows of a sack: who got there, when, and whether anyone blocked him.
export function whySacked(run, res) {
  const d = res.by ? run.byId[res.by] : null;
  const qb = run.byId[res.carrierId] || run.qb;
  const when = `${qb.label} held the ball for ${secs(res.t ?? run.t)}`;
  if (!d?.role) return when;
  const k = run.defense.indexOf(d);
  const phases = run.tape.map((f) => f.defense[k]?.rushPhase);
  const engaged = phases.includes("engaged");
  const blocker = d.rush?.blockerId ? run.byId[d.rush.blockerId] : null;
  const who = defenderName(d.role);
  if (engaged) return `${who} got past ${blocker ? `${blocker.label}'s block` : "his block"}. ${when}`;
  if (blocker) return `${who} got by ${blocker.label} before the block was set. ${when}`;
  if (phases.some(Boolean)) return `nobody was assigned to block ${who}. ${when}`;
  return `${who} came up from coverage. ${when}`;
}

// How a run or a catch after it went, from the tape alone.
export function howHeRan(run, res) {
  const c = res.carrierId ? run.byId[res.carrierId] : null;
  if (!c) return "";
  const d = res.by ? run.byId[res.by] : null;
  const end = res.td ? "scored" : res.oob ? "went out of bounds" : d?.role ? `was tackled by ${defenderName(d.role)}` : "was down";
  if (res.kind === "complete") {
    const i = run.tape.findIndex((f) => f.phase === "yac" && f.carrier);
    const caught = i < 0 ? null : run.tape[i].offense.find((o) => o.id === run.tape[i].carrier);
    if (!caught) return `${c.label} ${end}`;
    const air = Math.round(caught.y - run.los);
    const where = air < 0 ? `${-air} yd behind the line` : `${air} yd downfield`;
    const after = Math.max(0, res.yards - (caught.y - run.los));
    return `${caught.label} caught it ${where}, ${after.toFixed(1)} yd gained after the catch. ${c.label} ${end}`;
  }
  const k = run.offense.indexOf(c);
  const cross = k < 0 ? null : run.tape.find((f) => f.carrier === c.id && f.offense[k].y >= run.los);
  const lead = cross ? `${c.label} crossed the line at ${secs(cross.t)}` : `${c.label} never got past the line`;
  return `${lead} and ${end}`;
}
