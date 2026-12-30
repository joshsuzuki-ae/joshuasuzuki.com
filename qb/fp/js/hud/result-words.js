// Wording helpers the result models share.
import { playText } from "../../../js/sim/grading.js";

export const num = (v) => typeof v === "number" && Number.isFinite(v);
export const cap = (t) => (t ? t.charAt(0).toUpperCase() + t.slice(1) : "");
export const low = (t) => (t && /^[A-Z][a-z]/.test(t) && !/^(Lion|Ram|Mike|Will|Sam|No\.)/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t);
export const stop = (t) => {
  const s = String(t || "").trim();
  return !s || /[.!?…]$/.test(s) ? s : `${s}.`;
};
export const bare = (t) => String(t || "").trim().replace(/[.]$/, "");
export const pct = (v) => (num(v) ? `${Math.round(v * 100)}%` : "–");
export const sec = (v, d = 1) => (num(v) ? `${v.toFixed(d)} s` : "–");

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
export const clean = (t) => defenderWords(tidy(t));

export const manOf = (s, id) => (id && s && s.byId && s.byId[id]) || null;
export const jersey = (s, id) => {
  const d = manOf(s, id);
  return !d ? "" : d.num ? `No. ${d.num}` : d.label || "";
};
export const listOf = (xs) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}` : xs[0] || "");
export const routeName = (t) => (t ? cap(String(t).replace(/([a-z])([A-Z])/g, (_, a, b) => `${a} ${b.toLowerCase()}`)) : "");
export const slideWord = (v) => (v < 0 ? "Lion" : "Ram");

export const GAINS = new Set(["complete", "run", "scramble"]);

export const resultOf = (s, entry) => (entry && entry.result) || (s && s.result) || null;
export const isAway = (s, r) => !!r && r.kind === "incomplete" && (r.why === "thrown away" || !!(s && s.throwInfo && s.throwInfo.throwaway));
export const isThrow = (s, r) => !!r && (r.kind === "complete" || r.kind === "int" || (r.kind === "incomplete" && !isAway(s, r)));
export const converted = (entry, r) => (entry && entry.twoPt ? !!entry.twoPt.good : !!(r && (r.td || (entry && entry.firstDown))));
