// What the teach tape says at each beat.
import { COVERAGES } from "../../../js/sim/defense.js";
import { cap, stop, sec, sentences, clean, resultOf, isThrow } from "./result-words.js";
import { blurbFor, rushOf } from "./result-breakdown-model.js";
import { outcomeOf, reasonOf } from "./result-model.js";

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

// How long a caption stays up: the flow's own hold, and longer for more to read.
export function holdFor(caption, base = 2600) {
  if (!caption) return base;
  const words = `${caption.head || ""} ${caption.text || ""}`.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(5200, base + Math.max(0, words - 10) * 180);
}
