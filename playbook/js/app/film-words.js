// The words on the film card for what the man with the ball saw and did about it.
const NTH = ["first", "second", "third", "fourth", "fifth"];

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
