// How a drive's own tools read on the result bar. The words and the order
// are the dock's (tools-model.js), so a tool reads the same before the snap
// and after it.
import { cap } from "./result-words.js";
import { runoffWords, situationTools } from "./tools-model.js";

const GROUP = { timeout: "clock", spike: "clock", kneel: "clock", tempo: "clock", fg: "kick", punt: "kick" };
const ORDER = ["next", "pat", "two", "onside", "kickoff", "timeout", "spike", "kneel", "fg", "punt", "tempo"];

function runoffIn(tail) {
  if (tail === "2MW") return { seconds: 1, hitsTwoMin: true };
  if (tail === "expires") return { seconds: 1, expires: true };
  const m = /^-(\d+)s$/.exec(tail);
  return m ? { seconds: Number(m[1]) } : null;
}

// The series a try's label ("up 3", "down 2", "ties it") was written from.
function seriesIn(tail, pts) {
  if (tail === "ties it") return { us: 100, them: 100 + pts };
  const m = /^(up|down) (\d+)$/.exec(tail);
  return m ? { us: 100 + (m[1] === "up" ? 1 : -1) * Number(m[2]), them: 100 + pts } : {};
}

// One tool as the dock words it, from what its label alone tells.
function fromLabel(head, tail) {
  let m;
  let id;
  let info;
  const r = runoffIn(tail);
  if (tail && !r && !["ices it", "ties it"].includes(tail) && !/^(up|down) \d+$/.test(tail)) return null;
  if ((m = /^Timeout \((\d+)\)$/.exec(head))) [id, info] = ["timeout", { timeout: true, series: { timeouts: Number(m[1]) } }];
  else if (head === "Spike") [id, info] = ["spike", { spike: true }];
  else if (head === "Kneel") [id, info] = ["kneel", { kneelOffered: true, canKneelOut: tail === "ices it" }];
  else if ((m = /^(\d+)-yd FG(?: \((\d+)%\))?$/.exec(head))) [id, info] = ["fg", { fg: true, fgInfo: { dist: Number(m[1]), p: Number(m[2] || 0) / 100 } }];
  else if (head === "Punt") [id, info] = ["punt", { punt: true }];
  else if ((m = /^Tempo: (Hurry|Huddle)$/.exec(head))) [id, info] = ["tempo", { tempo: m[1] === "Hurry" }];
  else if ((m = /^(Kick PAT|Go for 2)(?: \(.+\))?$/.exec(head))) [id, info] = m[1] === "Kick PAT" ? ["pat", { pendingTry: true, series: seriesIn(tail, 1) }] : ["two", { pendingTry: true, series: seriesIn(tail, 2) }];
  else if (/^Onside kick(?: \(.+\))?$/.test(head)) [id, info] = ["onside", { canOnside: true, series: { over: {} } }];
  else if (head === "Kickoff") [id, info] = ["kickoff", { canOnside: true, series: { over: {} } }];
  else if (head === "Continue") [id, info] = ["kickoff", { series: { over: {} } }];
  else if (head === "Take the field") [id, info] = ["next", { recap: {} }];
  else return null;
  const t = situationTools({ series: {}, spikeRunoff: r, kickRunoff: r, ...info }, { phase: "dead" }).find((x) => x.id === id);
  // A field goal whose label leaves its chance out has none to show.
  if (id === "fg" && !m[2] && !t.tone) return { ...t, sub: runoffWords(r).text, title: "" };
  return t;
}

function parse(label) {
  const [head = "", ...rest] = String(label || "").split(" · ");
  return { head: head.trim(), tail: rest.join(" · ") };
}

// A Situation button's label ("47-yd FG (83%) · -13s") as { group, name, detail, tone }.
export function toolOf(label) {
  const { head, tail } = parse(label);
  const t = fromLabel(head, tail);
  if (t) return { group: GROUP[t.id] || "", name: t.label, detail: t.sub, tone: t.tone };
  const m = /^(.+?) \((.+)\)$/.exec(head);
  const detail = [m ? m[2] : "", tail ? cap(tail) : ""].filter(Boolean).join(" · ");
  return { group: "", name: m ? m[1] : head, detail, tone: "" };
}

// The game's buttons, by their labels, each with the tool it stands for, in
// the dock's order: [{ at, tool }]. `info` is the controller's
// availableActions(); a label it doesn't account for is read by itself.
export function resultTools(labels, info = null, phase = "dead") {
  const live = new Map(situationTools(info, { phase }).map((t) => [t.id, t]));
  const out = labels.map((label, at) => {
    const { head, tail } = parse(label);
    const own = fromLabel(head, tail);
    if (own) return { at, tool: live.get(own.id) || own };
    const t = toolOf(label);
    return { at, tool: { id: "", label: t.name, sub: t.detail, tone: t.tone, group: "tool" } };
  });
  const rank = (x) => (x.tool.id ? ORDER.indexOf(x.tool.id) : ORDER.length);
  return out.sort((a, b) => rank(a) - rank(b) || a.at - b.at);
}

// What letting the clock run costs, under "Next snap".
export function nextRunoffText(next) {
  return next.runoff ? runoffWords(next.runoff).text : next.sub;
}
