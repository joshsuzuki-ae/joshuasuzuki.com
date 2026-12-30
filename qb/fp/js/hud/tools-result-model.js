// How a drive's own tools read on the result bar.
import { cap } from "./result-words.js";

const TOOL_TAIL = { "2MW": ["To 2:00 warning", ""], expires: ["Clock expires", "bad"], "ices it": ["Ices it", "good"] };

// A Situation button's label ("47-yd FG (83%) · -13s") as { group, name, detail, tone }.
export function toolOf(label) {
  const [head = "", ...rest] = String(label || "").split(" · ");
  const tail = rest.join(" · ");
  let m;
  let group = "";
  let name = head.trim();
  let tone = "";
  const detail = [];
  if ((m = /^Timeout \((\d+)\)$/.exec(name))) [group, name] = ["clock", "Timeout"], detail.push(`${m[1]} left`);
  else if ((m = /^Tempo: (.+)$/.exec(name))) [group, name] = ["clock", "Tempo"], detail.push(m[1] === "Hurry" ? "Hurry-up" : m[1]);
  else if ((m = /^(\d+)-yd FG(?: \((\d+%)\))?$/.exec(name))) [group, name] = ["kick", `${m[1]}-yd FG`], m[2] && detail.push(m[2]);
  else if (name === "Punt") group = "kick";
  else if (name === "Spike" || name === "Kneel") group = "clock";
  else if ((m = /^(.+?) \((.+)\)$/.exec(name))) (name = m[1]), detail.push(m[2]);
  if (TOOL_TAIL[tail]) detail.push(TOOL_TAIL[tail][0]), (tone = TOOL_TAIL[tail][1]);
  else if ((m = /^-(\d+)s$/.exec(tail))) detail.push(`-${m[1]}s`);
  else if (tail) detail.push(cap(tail));
  return { group, name, detail: detail.join(" · "), tone };
}
