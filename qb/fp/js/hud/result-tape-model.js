// What the teach tape says at each beat.
import { COVERAGES } from "../../../js/sim/defense.js";
import { num, cap, stop, sec, sentences, clean, manOf, resultOf, isThrow } from "./result-words.js";
import { blurbFor, rushOf } from "./result-breakdown-model.js";
import { outcomeOf, reasonOf, screenTape } from "./result-model.js";
import { coverWords, shorten, eyesWords, glance, reasonWords } from "./tape-words.js";

const CLOSING = { sack: "Sack", scramble: "Whistle" };
const MARK = { sack: ["#ff5a4f", "sack"], scramble: ["#ffffff", "QB"] };

// The shared flow ends a tape with no throw after the Confirm beat. This
// adds the moment the play ended, or null where there is none to add.
export function closingBeat(beats, s, entry, duration = Infinity) {
  const r = resultOf(s, entry);
  if (!s || s.throwInfo || !r || !CLOSING[r.kind] || !entry || !entry.grade || !beats.length) return null;
  const end = num(s.result && s.result.t) ? s.result.t : num(r.t) ? r.t : s.t;
  const t = Math.min(end, duration);
  if (!num(t) || t < beats[beats.length - 1].t + 0.3) return null;
  const who = (r.kind === "sack" && manOf(s, (s.result && s.result.by) || r.by)) || s.qb;
  const [color, label] = MARK[r.kind];
  return { t, title: CLOSING[r.kind], text: "", closing: true, tele: () => (who ? [{ x: who.x, y: who.y, color, label }] : []) };
}

const headOf = (o) => (o.yards ? `${o.title} ${o.yards}` : o.title);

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
      const fam = m[3] === "undefined" || head.toLowerCase().includes(m[3].toLowerCase()) ? "" : m[3];
      const rush = rushOf(s);
      text = (call && coverWords(s.coverageKey, rush)) || glance(call && call.blurb ? sentences(blurbFor(call.blurb, rush))[0] || m[4] : m[4]);
      // One tag at most: the disguise, or the family the name hides.
      aside = m[2] ? "Rotated" : fam && !text.includes(fam) ? `${fam} rules` : "";
    } else text = glance(text.replace(/ rules: ([^:]+): /, " rules. $1: "));
  } else if (title === "Release") {
    const m = /^Ball out at ([\d.]+) s(?: to (\S+?))?\.\s*(.*)$/.exec(text);
    if (m) {
      head = m[2] ? `${sec(Number(m[1]), 2)} to ${m[2]}` : sec(Number(m[1]), 2);
      text = m[3] || (s && s.throwInfo && s.throwInfo.throwaway ? "Thrown away." : "");
    }
    text = glance(shorten(text));
    if (eyes && eyes.tape) text = `${text} ${eyesWords(eyes.tape)}`.trim();
  } else if (title === "Catch point" && entry) {
    head = headOf(outcomeOf(s, entry));
    const r = resultOf(s, entry);
    text = isThrow(s, r) && r.kind === "complete" ? reasonWords(reasonOf(s, entry)) : shorten(text);
    // What running in a clean pocket cost stays in the caption.
    const ran = isThrow(s, r) && /^(.*?)\. (Ran (?:in a clean pocket|before the rush came)[^.]*\.\d\)\.)/.exec(reasonOf(s, entry).full);
    if (ran) text = `${ran[1].split(": ")[0]}. ${ran[2]}`;
    // A bare "Dropped." or "Broken up." says less than the reason does.
    if (!text || /^(?:Dropped|Broken up|Tipped|Contested|Off target|Incomplete)\.$/.test(text)) {
      const why = reasonWords(reasonOf(s, entry));
      text = text && why && !/^Dropped/.test(text) ? `${text} ${why}` : why || text;
    }
    text = glance(text);
    const flag = screenTape(s, entry);
    if (flag) ({ text, aside } = flag);
  } else if (beat.closing && entry) {
    head = headOf(outcomeOf(s, entry));
    const why = reasonOf(s, entry);
    aside = why.id === "sack-even" ? why.tag : "";
    text = reasonWords(why);
  } else if (title === "Pre-snap") {
    const m = /^They showed ([\w-]+)(, but it was a disguise)?\. (.*)$/.exec(text);
    if (m) {
      head = `${cap(m[1])} look`;
      aside = m[2] ? "Disguised" : "";
      text = m[3];
    }
    text = glance(shorten(text));
  } else text = glance(shorten(text));
  return { title, head, text: stop(text), aside };
}

// How long a caption stays up: the flow's own hold, and longer for more to read.
export function holdFor(caption, base = 2600) {
  if (!caption) return base;
  const words = `${caption.head || ""} ${caption.text || ""}`.trim().split(/\s+/).filter(Boolean).length;
  return Math.min(5200, base + Math.max(0, words - 10) * 180);
}
