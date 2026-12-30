// The words around play: what a toast, a banner and the radio caption say and
// how they are laid out. No DOM, so tests run under Node.

const clean = (t) => String(t == null ? "" : t).replace(/\s+/g, " ").trim();
const bare = (t) => (/[^.…]\.$/.test(t) ? t.slice(0, -1) : t);
const cap = (t) => (t ? t[0].toUpperCase() + t.slice(1) : t);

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

// ---------------------------------------------------------------- banners

const B = (kind, tone, title, detail = "") => ({ kind, tone, title, detail });

const BANNERS = {
  touchdown: ["td", "score", "Touchdown"],
  dime: ["dime", "score", "Dime"],
  picked: ["int", "bad", "Intercepted"],
  sack: ["sack", "bad", "Sacked"],
  "strip sack": ["sack", "bad", "Strip sack"],
  "first down": ["first", "good", "First down"],
  "delay of game": ["delay", "warn", "Delay of game"],
  "2:00 warning": ["warning", "info", "Two-minute warning"],
  "2-pt good!": ["two", "good", "Two-point good"],
  "2-pt failed": ["two", "bad", "Two-point no good"],
  "pat good": ["pat", "good", "Extra point good"],
  "pat missed": ["pat", "bad", "Extra point missed"],
  "onside recovered!": ["onside", "good", "Onside recovered"],
  "onside failed": ["onside", "bad", "Onside failed"],
  safety: ["safety", "bad", "Safety"],
  "turnover on downs": ["downs", "bad", "Turnover on downs"],
  "your ball": ["ball", "good", "Your ball"],
  "opponent scored": ["opp", "bad", "Opponent scored"],
  "second half": ["half", "info", "Second half"],
};

export function bannerOf(raw, tone = "") {
  const text = clean(raw);
  const fg = /^(\d+)-yd FG (GOOD!|Missed)$/i.exec(text);
  if (fg) return /good/i.test(fg[2]) ? B("fg", "good", "Field goal good", `${fg[1]} yds`) : B("fg", "bad", "Field goal missed", `${fg[1]} yds`);
  const known = BANNERS[text.toLowerCase()];
  if (known) return B(known[0], known[1], known[2]);
  return B("other", tone === "bad" ? "bad" : tone === "good" ? "good" : "info", text);
}

// The banner a finished play earns before its grade is in, or null.
export function earlyBanner(s, { twoPt = false } = {}) {
  const r = s && s.result;
  if (!r || twoPt) return null;
  if (r.td && r.kind !== "int") return "Touchdown";
  if (r.kind === "int") return "Picked";
  return null;
}

export const BANNER_MIN = 0.7; // seconds; anything shorter only flashes

// How long after the play ends the cut to the result waits so that banner
// can be read. Space still cuts at once.
export function bannerHold(text, replayAt) {
  return Math.max(replayAt, text === "Touchdown" ? 1.6 : 1.25);
}

// A dime is known only once the grade is in, `at` seconds after the play
// ended. The cut waits long enough to read it.
export const DIME_HOLD = 0.9;
export function dimeHold(replayAt, at) {
  return Math.max(replayAt, at + DIME_HOLD);
}

// What becomes of a play's banner with `left` seconds before the cut to the
// result: "show" or "skip".
export function bannerPlan(b, left) {
  if (b.kind === "first") return "skip"; // the yardage readout says it already
  return left >= BANNER_MIN ? "show" : "skip";
}

// A few facts under the big word.
export function bannerDetail(b, s) {
  const r = s && s.result;
  if (!r) return "";
  const who = (id) => (id && s.byId && s.byId[id] ? s.byId[id].label : "");
  const n = Math.round(r.yards || 0);
  const yds = n > 0 ? `${n} ${n === 1 ? "yd" : "yds"}` : "";
  if (b.kind === "td" || b.kind === "dime") {
    const man = r.kind === "scramble" ? "QB" : r.kind === "run" ? who(s.carrier) || "Run" : who(r.catcher || (s.throwInfo && s.throwInfo.targetId));
    return [man, yds].filter(Boolean).join(" · ");
  }
  if (b.kind === "int") {
    if (r.pick6) return "Returned for a touchdown";
    const man = who(s.throwInfo && s.throwInfo.targetId);
    return man ? `Intended for ${man}` : "";
  }
  return b.detail;
}

// The line under the yardage. While the ball is moving it counts down to the
// line to gain; once the play is over it says what happened.
export function yardTag(yd, need) {
  if (!yd) return "";
  if (yd.final) return yd.tag || "";
  if (yd.tag && yd.tag !== "GAIN") return yd.tag;
  if (!Number.isFinite(need) || !Number.isFinite(yd.yards)) return yd.tag || "";
  const left = Math.ceil(need - 0.05) - yd.yards;
  // The counter has rounded up to the line; the ball is still short of it.
  return left > 0 ? `${left} to go` : "Inches";
}

// ---------------------------------------------------------------- radio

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
    if (l.kind === "wristband") text = text.replace(/^Wristband\s+/i, "");
    if (l.kind === "kill") {
      text = text.replace(/^(Kill|Check)\s+/i, "");
    }
    const last = out[out.length - 1];
    const word = { i, kind: l.kind, text };
    if (last && last.id === id) last.words.push(word);
    else out.push({ id, label, words: [word] });
  });
  for (const g of out) if (g.id === "tags" && g.words.length === 1) g.label = "Route";
  return out;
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
