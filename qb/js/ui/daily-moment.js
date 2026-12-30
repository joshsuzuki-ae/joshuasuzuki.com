// The words for a Daily snap's moment ("Two-minute drill"), shared by First
// Person and QB1. Reads only moment.label, score, us, them, quarter and
// clock. A snap without a moment gets nothing. No DOM here.
import { clockRegime } from "../sim/series.js";

export const MOMENT_SEP = " · ";
// The draw keeps labels to 24 characters; this only guards against odd data.
const LONGEST = 32;

const whole = (v) => (typeof v === "number" && Number.isFinite(v) && Math.abs(v) < 100 ? Math.round(v) || 0 : null);

function tidy(v) {
  if (typeof v !== "string") return "";
  const text = v.replace(/[\u0000-\u001f\u007f\s]+/g, " ").trim();
  if (text.length <= LONGEST) return text;
  const cut = text.slice(0, LONGEST - 1);
  const at = cut.lastIndexOf(" ");
  return `${(at > LONGEST / 2 ? cut.slice(0, at) : cut).replace(/[\s,;:·-]+$/, "")}…`;
}

// The label of a scenario, or of a snap kept for resuming.
export function momentLabel(x) {
  if (!x || typeof x !== "object") return "";
  const m = (x.scenario && x.scenario.moment) || x.moment;
  return m && typeof m === "object" ? tidy(m.label) : "";
}

// What a saved snap keeps of its moment.
export function keptMoment(snap) {
  const label = momentLabel(snap);
  return label ? { moment: { label } } : {};
}

function marginOf(sc) {
  const us = whole(sc.us), them = whole(sc.them);
  if (us !== null && them !== null && us >= 0 && them >= 0) return whole(us - them);
  return whole(sc.score);
}

function quarterOf(q) {
  if (typeof q === "number") return Number.isInteger(q) && q >= 1 && q <= 4 ? q : null;
  const m = typeof q === "string" ? /^Q?([1-4])$/i.exec(q.trim()) : null;
  return m ? Number(m[1]) : null;
}

function secondsOf(c) {
  if (typeof c === "number") return Number.isFinite(c) && c >= 0 && c <= 900 ? Math.ceil(c) : null;
  const m = typeof c === "string" ? /^(\d{1,2}):([0-5]\d)$/.exec(c.trim()) : null;
  if (!m) return null;
  const s = Number(m[1]) * 60 + Number(m[2]);
  return s <= 900 ? s : null;
}

const clockWords = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
const standingWords = (m) => (m === 0 ? "Tied" : `${m > 0 ? "Up" : "Down"} ${Math.abs(m)}`);

// Whether the offense is racing the clock: the last two minutes of the half,
// or of the game without the lead.
function hurrying(quarter, seconds, margin) {
  if (quarter === null || seconds === null || seconds > 120) return false;
  if (quarter === 4 && margin === null) return false;
  const m = margin || 0;
  return clockRegime({ quarter, clock: seconds, us: Math.max(0, m), them: Math.max(0, -m) }).mode === "hurry";
}

// Everything said of a scenario's moment, or null when it has none:
// { label, title, standing, clock, quarter, time, text, hurry }.
export function momentWords(sc) {
  const label = sc && sc.moment && typeof sc.moment === "object" ? tidy(sc.moment.label) : "";
  if (!label) return null;
  const margin = marginOf(sc), q = quarterOf(sc.quarter), s = secondsOf(sc.clock);
  const standing = margin === null ? "" : standingWords(margin);
  const clock = s === null ? "" : clockWords(s);
  const quarter = q === null ? "" : `Q${q}`;
  const time = [clock, quarter].filter(Boolean).join(" ");
  const title = label.toUpperCase();
  return {
    label,
    title,
    standing,
    clock,
    quarter,
    time,
    text: [title, standing, time].filter(Boolean).join(MOMENT_SEP),
    hurry: hurrying(q, s, margin),
  };
}

// The voices' intensity for a Daily snap with a moment. Null for any other.
export function momentMood(sc) {
  const w = momentWords(sc);
  if (!w) return null;
  return { twoMinute: w.hurry, hurryUp: w.hurry };
}
