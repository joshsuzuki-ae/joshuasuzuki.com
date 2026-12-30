// The words around play: what a toast, a banner and the radio caption say and
// how they are laid out. No DOM, so tests run under Node.
import { clean, bare, cap } from "./live-text.js";
export * from "./live-text.js";
export * from "./live-banner-words.js";
export * from "./live-radio-words.js";

// ---------------------------------------------------------------- toasts

// Long enough to read: a short call is gone quickly, a sentence stays.
export function readTime(text, floor = 0) {
  return Math.round(Math.max(floor, Math.min(6000, 1100 + 42 * clean(text).length)));
}

const T = (kind, icon, label, text, note = "", more = {}) => ({ kind, icon, label, text, note, ...more });

const RULES = [
  // Calls at the line.
  [/^"?(.+?) is the Mike!"? Slide (left|right)\.?$/i, (m) => T("call", "shield", "Mike", m[1], `Slide ${m[2]}`)],
  [/^Lion! Lion!$/, () => T("call", "left", "Slide left", "Lion! Lion!")],
  [/^Ram! Ram!$/, () => T("call", "right", "Slide right", "Ram! Ram!")],
  [/^Max protect: (.+)$/, (m) => T("call", "shield", "Max protect", cap(bare(m[1])))],
  [/^Back to the called protection\.?$/, () => T("call", "shield", "Protection", "Back to the called protection")],
  [/^Shift!$/, () => T("call", "swap", "", "Shift!")],
  [/^(\S+) in motion\.?$/, (m) => T("quiet", "swap", "", `${m[1]} in motion`)],
  [/^They (reset|flinched)\.?$/, (m) => T("info", "eye", "", `They ${m[1]}`, "", { follow: true })],
  [/^(\S+) didn't get it: (.+)$/, (m) => T("bad", "alert", "Missed call", `${m[1]} didn't get it`, cap(bare(m[2])), { follow: true })],
  [/^Silent count: (.+)$/, (m) => T("warn", "alert", "Silent count", cap(bare(m[1])))],
  [/^(.*Ready, break!)$/, (m) => T("quiet", "speaker", "", m[1])],
  [/^Radio's off at 15\.?$/, () => T("warn", "radio", "", "Radio off at 15", "", { about: "cut" })],
  [/^That's (\S+)\. You need (\S+?)\.?$/, (m) => T("bad", "alert", "Wristband", `That's ${m[1]}`, `You need ${m[2]}`)],
  [/^Wrong word: (.+)$/, (m) => T("bad", "alert", "Wrong word", cap(bare(m[1])))],
  [/^Busted call: (.+)$/, (m) => T("bad", "alert", "Busted call", cap(bare(m[1])))],
  [/^Teach tape: (.+)$/, (m) => T("info", "film", "Teach tape", cap(bare(m[1])))],
  // In play.
  [/^Scramble drill!$/, () => T("live", "run", "", "Scramble drill", "", { yields: true })],
  [/^Tucks it and runs\.?$/, () => T("live", "run", "", "Tuck and run")],
  [/^Pulled it! QB keep\.?$/, () => T("live", "run", "", "QB keep")],
  [/^Broken tackle!$/, () => T("good", "bolt", "", "Broken tackle")],
  [/^Made him miss!$/, () => T("good", "bolt", "", "Made him miss")],
  // Clock and situation news.
  [/^Delay of game\. (.+?)\. (Replay the down)\.?$/, (m) => T("bad", "flag", "Delay of game", m[1], m[2], { about: "delay" })],
  [/^Delay of game[.:] (.+)$/, (m) => T("bad", "flag", "Delay of game", bare(m[1]), "", { about: "delay" })],
  [/^(\d\w+ consecutive delay) — (.+?)(?: \((.+)\)|: (.+?))\.?$/, (m) => T("bad", "flag", cap(m[2]), m[1], cap(m[3] || m[4]), { about: "delay" })],
  [/^Delay of game \((.+?)\)\.?\s*(.*)$/, (m) => T("bad", "flag", "Delay of game", cap(m[1]), bare(m[2]), { about: "delay" })],
  [/^Two-minute warning — (.+)$/, (m) => T("info", "clock", "Two-minute warning", cap(bare(m[1])), "", { about: "warning" })],
  [/^End of Q(\d)(?: — (.+?))?\.?$/, (m) => T("info", "clock", `End of Q${m[1]}`, m[2] ? cap(m[2]) : "Quarter over")],
  [/^Timeout called — clock stopped \((\d+) left\)\.?$/, (m) => T("info", "clock", "Timeout", "Clock stopped", `${m[1]} left`)],
  [/^Timeout called — play clock reset to (\d+) \(clock was already stopped, (\d+) left\)\.?$/, (m) => T("info", "clock", "Timeout", `Play clock reset to ${m[1]}`, `${m[2]} left`)],
  [/^Timeout called — (.+)$/, (m) => T("info", "clock", "Timeout", cap(bare(m[1])))],
  [/^Spiked it — (.+)$/, (m) => T("info", "clock", "Spike", cap(bare(m[1])))],
  [/^(?:Knelt it|Victory formation) — (.+)$/, (m) => T("info", "clock", "Kneel", cap(bare(m[1])))],
  [/^Going for two (.+?)!?$/, (m) => T("info", "flag", "Going for two", cap(m[1]))],
  [/^Defense calls timeout \((\d+) left\)\.?$/, (m) => T("info", "clock", "Defense timeout", `${m[1]} left`)],
  [/^Touchdown! Kick the PAT \(1\) or go for 2 \(2\)\.?$/, () => T("good", "flag", "Touchdown", "Kick the extra point or go for two", "", { about: "td", waits: true })],
  [/^Tempo: (.+?)(?: \((.+)\))?\.?$/, (m) => T("info", "clock", "Tempo", cap(bare(m[1])), m[2] ? cap(m[2]) : "")],
  [/^Clock expired/, (m, t) => T("bad", "clock", "", bare(t))],
  [/^(No timeouts|Cannot |Already called|Trailing —|Out of field goal range|Punt is only|Inside opponent)|unavailable right now/, (m, t) => T("warn", "alert", "", bare(t))],
  [/^Already sliding (Lion|Ram)/, (m) => T("warn", m[1] === "Lion" ? "left" : "right", "", `Already sliding ${m[1]}`)],
  [/^(Already killed|The radio is off|One audible|No back or tight end|Too late to|No handoff|You kept the ball|No receiver|No checkdown)|isn't running a route/, (m, t) => T("warn", "alert", "", bare(t))],
  [/^(Mouse to look|Drag to look|Turn sideways|Press (1|Tab)|Look at a receiver)/, (m, t) => T("hint", "info", "", t)],
];

const CALLS = { kill: ["swap", "Kill"], audible: ["swap", "Audible"], dummy: ["speaker", "Dummy call"], hardCount: ["speaker", "Hard count"] };

// `kind` is the engine event's kind when the line came from one.
export function toastOf(raw, kind = "") {
  const text = clean(raw);
  if (!text) return null;
  if (CALLS[kind]) {
    const [icon, label] = CALLS[kind];
    // "Kill, kill!" reads better with both words alike.
    const said = (kind === "kill" ? text.replace(/^(.+?), (.+)!$/, (_, a) => `${a}! ${a}!`) : text).replace(/\.{3}/g, "…");
    return T("call", icon, label, said);
  }
  for (const [re, make] of RULES) {
    const m = re.exec(text);
    if (m) return make(m, text);
  }
  return T("info", "info", "", text.length <= 48 ? bare(text) : text);
}

export const toastLine = (t) => [t.label, t.text, t.note].filter(Boolean).join(" ");

// What to show when `next` arrives while `prev` is up. A reaction to a call
// joins the call instead of wiping it.
export function mergeToast(prev, next, age) {
  if (!prev || !next) return next;
  // Once he has tucked it, the receivers breaking off is not the news.
  if (next.yields && prev.kind === "live" && age < 1500) return prev;
  if (next.follow && (prev.kind === "call" || prev.kind === "quiet") && age < 900) {
    return { ...prev, kind: next.kind === "bad" ? "bad" : prev.kind, icon: next.kind === "bad" ? "alert" : prev.icon, note: [next.text, next.note].filter(Boolean).join(": ") };
  }
  return next;
}

// ---------------------------------------------------------------- placement

const hits = (a, b, gap = 0) => a.left < b.right + gap && a.right > b.left - gap && a.top < b.bottom + gap && a.bottom > b.top - gap;
export const overlaps = hits;

// The widest free stretch of a horizontal band.
export function freeSpan(obstacles, top, bottom, left, right, gap = 8) {
  const cuts = obstacles.filter((o) => o.top < bottom + gap && o.bottom > top - gap).map((o) => [o.left - gap, o.right + gap]).sort((a, b) => a[0] - b[0]);
  let best = null;
  let at = left;
  const take = (a, b) => {
    if (b > a && (!best || b - a > best.right - best.left)) best = { left: a, right: b };
  };
  for (const [a, b] of cuts) {
    take(at, Math.min(a, right));
    at = Math.max(at, b);
  }
  take(at, right);
  return best;
}

// Where a floating piece of size w×h goes: as near (cx, y) as it can without
// covering anything. `dir` 1 searches downward, -1 upward. Returns { left, top, fits }.
export function findSpot({ w, h, cx, y, dir = 1, bounds, obstacles, gap = 8, reach = Infinity }) {
  const clampX = (x) => Math.max(bounds.left, Math.min(bounds.right - w, x));
  const clampY = (v) => Math.max(bounds.top, Math.min(bounds.bottom - h, v));
  const x0 = clampX(cx - w / 2);
  const y0 = clampY(y);
  const free = (x, v) => !obstacles.some((o) => hits({ left: x, top: v, right: x + w, bottom: v + h }, o, gap - 0.5));
  if (free(x0, y0)) return { left: x0, top: y0, fits: true };
  const ys = new Set([y0]);
  const xs = new Set([x0]);
  for (const o of obstacles) {
    ys.add(clampY(o.bottom + gap));
    ys.add(clampY(o.top - gap - h));
    xs.add(clampX(o.right + gap));
    xs.add(clampX(o.left - gap - w));
  }
  let best = null;
  let cost = Infinity;
  for (const v of ys) {
    const dy = (v - y0) * dir;
    if (Math.abs(dy) > reach) continue;
    for (const x of xs) {
      // Moving against the preferred direction or sideways costs more.
      const c = (dy >= 0 ? dy : -dy * 2.5) + Math.abs(x - x0) * 0.8;
      if (c < cost && free(x, v)) {
        cost = c;
        best = { left: x, top: v, fits: true };
      }
    }
  }
  return best || { left: x0, top: y0, fits: false };
}
