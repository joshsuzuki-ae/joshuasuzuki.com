// How the radio caption is laid out.
import { clean } from "./live-text.js";

const GROUPS = {
  personnel: ["look", "Formation"],
  formation: ["look", "Formation"],
  strength: ["look", "Formation"],
  motion: ["motion", "Motion"],
  protection: ["protect", "Protection"],
  concept: ["play", "Play"],
  wristband: ["play", "Wristband"],
  tag: ["tags", "Routes"],
  kill: ["kill", "Kill"],
  count: ["count", "Count"],
  break: ["break", ""], // "Ready, break!" needs no label
};

// The call in labeled groups, in the order it is spoken. Each word keeps its
// index in `lines`.
export function callGroups(lines) {
  const out = [];
  (lines || []).forEach((l, i) => {
    let text = clean(l && l.text);
    if (!text) return;
    let [id, label] = GROUPS[l.kind] || ["other", ""];
    let lead = "";
    if (l.kind === "wristband") {
      lead = "Wristband";
      text = text.replace(/^Wristband\s+/i, "");
    }
    if (l.kind === "kill") {
      lead = /^Check\s/i.test(text) ? "Check" : "Kill";
      text = text.replace(/^(Kill|Check)\s+/i, "");
    }
    const last = out[out.length - 1];
    const word = { i, kind: l.kind, text };
    if (last && last.id === id) last.words.push(word);
    else out.push({ id, label, lead, words: [word] });
  });
  for (const g of out) {
    if (g.id === "tags" && g.words.length === 1) g.label = "Route";
    g.lead = leadOf(g);
  }
  return out;
}

// The one label a group keeps in the compact caption, where the call runs
// on as it is spoken: the word taken off its front, or a name for words
// that say too little alone.
function leadOf(g) {
  if (g.lead) return g.lead;
  const text = g.words.map((w) => w.text).join(" ");
  if (g.id === "count") return /^silent$/i.test(text) ? "Count" : "";
  if (!/^[\d\s-]+$/.test(text)) return "";
  if (g.id === "protect" || g.id === "play") return g.label;
  return g.words[0].kind === "personnel" ? "Personnel" : "";
}

// Whether a cut at 15 takes the unheard words out of the compact caption.
// A replay holds only what may be heard again, so it keeps every word, and
// so does a call cut before its first word: no caption is left without any.
export function dropsUnheard(groups, heard, replay = false) {
  return !replay && groups.some((g) => heard > g.words[0].i);
}

// Who is speaking, in a word, for the compact caption.
export function radioTag(who, relay) {
  if (relay) return "Huddle";
  return /^Replay/.test(who || "") ? "Replay" : "Coach";
}

export function radioSource(who, relay) {
  if (relay) return { name: "Huddle", note: "You relay the call", icon: "helmet" };
  if (/^Replay/.test(who || "")) return { name: "Coach", note: /held/.test(who) ? "Replay · clock held" : "Replay", icon: "radio" };
  return { name: "Coach", note: "On the radio", icon: "radio" };
}

// The narrowest width that keeps `widths` in as few rows as `max` does, so a
// wrapped call never leaves one group alone on its last row.
export function balancedWidth(widths, gap, max) {
  const rows = (w) => {
    let n = 1;
    let at = 0;
    for (const x of widths) {
      if (at && at + gap + x > w) {
        n++;
        at = x;
      } else at += (at ? gap : 0) + x;
    }
    return n;
  };
  const want = rows(max);
  const total = widths.reduce((a, x) => a + x, 0) + gap * Math.max(0, widths.length - 1);
  if (want === 1) return Math.min(max, total);
  let lo = Math.max(...widths, total / want);
  let hi = max;
  while (hi - lo > 2) {
    const mid = (lo + hi) / 2;
    if (rows(mid) <= want) hi = mid;
    else lo = mid;
  }
  return Math.ceil(hi);
}
