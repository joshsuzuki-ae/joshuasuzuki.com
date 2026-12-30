// The end of a situation: the verdict over the final score, the drives drawn
// on one field, the snaps, and what he did set against the real game.
import { h, svg, icon, button, wearVars, mark, teamTag, grade, tabs, legend, scroller, scrollKeys } from "./kit.js";
import { cue } from "./bridge.js";
import { situations } from "./parts.js";
import { situationCard, situationGroups, spotWords, downWords, plural } from "./model.js";
import { clockText, QUARTER } from "../../../js/sim/series.js";

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const dash = (a, b) => `${a}–${b}`;

// ------------------------------------------------------------ the record

export const RECORD_KEY = "qb-fp:menus-cleared:v1";
const count = (v) => (Number.isInteger(v) && v > 0 ? v : 0);
const isDay = (v) => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
const gradeOf = (v) => {
  const n = typeof v === "string" && v.trim() !== "" ? Number(v) : v;
  return num(n) === null ? null : clamp(n, 0, 100);
};

// Every situation's record this browser kept; nothing when it can't be read.
export function readRecord(store) {
  try {
    const all = JSON.parse(store.getItem(RECORD_KEY) || "null");
    return all && typeof all === "object" && !Array.isArray(all) ? all : {};
  } catch {
    return {};
  }
}

function entryOf(raw) {
  if (!raw || typeof raw !== "object") return { tries: 0, cleared: 0, best: null, last: null };
  const cleared = count(raw.cleared);
  return { tries: Math.max(count(raw.tries), cleared), cleared, best: gradeOf(raw.best), last: isDay(raw.last) ? raw.last : null };
}

const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

// One more finished try. Returns { before, after, all }, or null when the
// browser won't keep it.
export function writeRecord(store, id, { cleared, grade: g = null, day = null }) {
  if (!store || !id) return null;
  try {
    const all = readRecord(store);
    const before = entryOf(Object.prototype.hasOwnProperty.call(all, id) ? all[id] : null);
    const now = gradeOf(g);
    const after = {
      tries: before.tries + 1,
      cleared: before.cleared + (cleared ? 1 : 0),
      best: now === null ? before.best : before.best === null ? now : Math.max(before.best, now),
      last: isDay(day) ? day : today(),
    };
    const kept = { ...all, [id]: after };
    store.setItem(RECORD_KEY, JSON.stringify(kept));
    return { before, after, all: kept };
  } catch {
    return null;
  }
}

// A finished game counts once, however often its end is drawn.
const counted = new WeakMap();
function recordOnce(sg, id, result) {
  if (counted.has(sg)) return counted.get(sg);
  let store = null;
  try {
    store = window.localStorage;
  } catch {
    store = null;
  }
  const rec = writeRecord(store, id, result);
  counted.set(sg, rec);
  return rec;
}

const clearedIn = (all, id) => (all && Object.prototype.hasOwnProperty.call(all, id) ? entryOf(all[id]).cleared > 0 : false);

// What the record says about this try.
export function recordWords(rec, cleared, g) {
  if (!rec) return { tries: "", best: "", fresh: false };
  const { before, after } = rec;
  const tries = cleared ? (before.cleared ? `Cleared ${after.cleared} times` : after.tries === 1 ? "Cleared on the first try" : `Cleared on try ${after.tries}`) : before.cleared ? `Try ${after.tries} · Cleared before` : after.tries === 1 ? "First try" : `Try ${after.tries}`;
  const now = gradeOf(g);
  const fresh = now !== null && before.best !== null && now > before.best;
  const best = fresh ? "New best" : before.best !== null && (now === null || now < before.best) ? `Best ${before.best.toFixed(1)}` : "";
  return { tries, best, fresh };
}

// The situation to play after `id`: the next one not yet cleared, in the
// order the picker lists them, or simply the next when all are cleared.
export function nextSituation(cards, id, all = {}) {
  const order = situationGroups.map((g) => g.id);
  const list = [...order.flatMap((g) => cards.filter((c) => c && c.group === g)), ...cards.filter((c) => c && !order.includes(c.group))];
  const at = list.findIndex((c) => c.id === id);
  const rest = at < 0 ? list : [...list.slice(at + 1), ...list.slice(0, at)];
  return rest.find((c) => !clearedIn(all, c.id)) || rest[0] || null;
}

// ------------------------------------------------------------ the facts

// The live game behind `f`, when it is the same game.
export function gameBehind(f, info) {
  const g = info && info.game;
  const sg = g && g.sitGame;
  if (!g || !g.situation || !sg) return null;
  const over = sg.over || sg;
  const card = situationCard(g.situation.id);
  const drives = (sg.over ? sg.over.drives : sg.drives) || [];
  const same = (card ? card.name : g.situation.title) === f.title && (over.us ?? 0) === f.us.points && (over.them ?? 0) === f.them.points && drives.length === f.drives.length && (g.snaps || []).length === f.snaps.length && (!sg.over || (sg.over.reason || "Final whistle.") === f.reason);
  return same ? g : null;
}

const VERDICT = {
  good: { win: "Victory", hold_lead: "Lead held", score_half: "Scored in time", tie: "Overtime forced" },
  even: { win: "Tied", score_half: "Short of target" },
  bad: { win: "Defeat", hold_lead: "Lead lost", score_half: "Empty at halftime" },
};

// The headline over the score, and the line under it.
export function verdictWords(f, ctx) {
  const goal = ctx && ctx.goal;
  const set = VERDICT[f.tone] || VERDICT.bad;
  if (!goal) return { head: f.text, say: f.reason, more: "" };
  const level = f.us.points === f.them.points;
  const head = f.tone === "good" && goal === "tie_or_win" && level ? set.tie : set[goal] || set.win;
  return { head, say: f.reason, more: storyOf(f, ctx) };
}

const standing = (m) => (m > 0 ? `up ${m}` : m < 0 ? `down ${-m}` : "tied");

// Where he took over and how it went from there, in one sentence.
export function storyOf(f, ctx) {
  const { start, goal, target } = ctx;
  const scored = f.us.points - start.us;
  const allowed = f.them.points - start.them;
  const left = clockText(start.clock);
  const from = standing(start.us - start.them);
  const them = f.them.city || f.them.code;
  if (goal === "score_half") {
    const need = target >= 6 ? "a touchdown" : "points";
    return `You had ${left} to find ${need}.`;
  }
  const since = scored > allowed ? `outscored ${them} ${dash(scored, allowed)}` : scored < allowed ? `${them} outscored you ${dash(allowed, scored)}` : scored ? `both sides scored ${scored}` : "nobody scored from there";
  const took = `You took over ${from} with ${left} left`;
  if (goal === "hold_lead" && f.tone === "good") return `${took} and ${scored > allowed ? `stretched it, outscoring ${them} ${dash(scored, allowed)}` : allowed > scored ? (scored > 0 ? `held on, though ${since}` : `held on, though ${them} scored ${allowed}`) : "saw it out"}.`;
  if (f.tone === "good" && scored > allowed) return `${took} and outscored ${them} ${dash(scored, allowed)} the rest of the way.`;
  if (scored > allowed) return `${took} and ${since}, which wasn't enough.`;
  return `${took}, and ${since}.`;
}

const KIND = { td: "Touchdown", fg: "Field goal", fgMiss: "Missed field goal", punt: "Punt", downs: "Turnover on downs", int: "Interception", fumble: "Fumble lost", safety: "Safety", clock: "Time ran out", expired: "Time ran out" };
const LOST = new Set(["int", "fumble", "downs", "safety"]);

// A spot on the shared field (0 is his own goal line) in team codes.
export function spotCode(x, us, them) {
  const y = Math.round(clamp(x, 0, 100));
  if (y === 50) return "Midfield";
  return y < 50 ? `${us} ${Math.max(1, y)}` : `${them} ${Math.max(1, 100 - y)}`;
}

function driveName(d, kind, ours, note, { last, lead }) {
  const half = d.endQuarter === 2;
  const kick = /(\d+)-yard field goal/.exec(note);
  const punt = /Punted (\d+) yards/.exec(note);
  let name = KIND[kind] || (note ? note.replace(/\.$/, "") : "Drive");
  let tag = "";
  if (kind === "td") {
    const o = d.over || {};
    if (o.tryKind === "two") tag = o.tryGood ? "2-pt good" : "2-pt failed";
    else if (o.tryKind === "pat" && o.tryGood === false) tag = "PAT missed";
    else if (o.tryKind === "none") tag = "At the whistle";
    else if (!ours) tag = (/2-pt good|2-pt failed|PAT missed/.exec(note) || [""])[0];
  } else if (kind === "fg" && kick) name = `${kick[1]}-yd field goal`;
  else if (kind === "fgMiss" && kick) name = `Missed ${kick[1]}-yd FG`;
  else if (kind === "punt") {
    if (punt) name = `${punt[1]}-yd punt`;
    else if (d.over && d.over.touchback) tag = "Touchback";
    else if (!ours && /3-and-out/.test(note)) tag = "3-and-out";
  } else if (kind === "clock" || kind === "expired") {
    if (/10-second runoff/.test(note)) tag = "10-sec runoff";
    else if (!ours && /knelt out/.test(note)) name = "Knelt out the clock";
    else if (!ours && /ran out the remaining/.test(note)) name = "Ran out the clock";
    else if (ours && last && lead > 0 && !half) name = "Ran out the clock";
    else if (half) name = "Half ran out";
  }
  if (ours && kind === "int" && d.points < 0) tag = "Returned for TD";
  if (!ours && LOST.has(kind)) tag = kind === "downs" ? "Stop" : kind === "safety" ? "Your defense" : "Takeaway";
  return { name, tag };
}

// Each possession with where it went on one field: his goal line at 0, theirs
// at 100. Without the live game only the words are known.
export function driveRows(f, ctx) {
  const raw = ctx ? ctx.drives : null;
  if (!raw) return f.drives.map((d) => ({ ...d, name: d.text, tag: "", meta: d.plays, lane: null, clock: "", after: "", mood: d.points ? (d.ours === d.points.startsWith("+") ? "good" : "bad") : "" }));
  const many = new Set(raw.map((d) => d.startQuarter)).size > 1;
  let us = ctx.start.us;
  let them = ctx.start.them;
  const rows = raw.map((d, i) => {
    const base = f.drives[i];
    const ours = d.side === "us";
    const kind = (d.over && d.over.kind) || d.outcome || d.kind || "";
    const note = d.note || (d.over && d.over.note) || "";
    const pts = num(d.points) || 0;
    let gainUs = 0;
    let gainThem = 0;
    if (ours) {
      if (pts > 0) gainUs = pts;
      else gainThem = -pts;
    } else if (kind === "safety") gainUs = 2;
    else gainThem = Math.max(0, pts);
    us += gainUs;
    them += gainThem;
    const from = num(ours ? d.startLos : d.startSpot);
    const yards = ours ? (from !== null && num(d.endLos) !== null ? Math.round(d.endLos - from) : null) : num(d.yards) === null ? null : Math.round(d.yards);
    let lane = null;
    let spot = "";
    if (from !== null && yards !== null) {
      const to = clamp(kind === "td" ? 100 : from + yards, 0, 100);
      const a = ours ? from : 100 - from;
      const b = ours ? to : 100 - to;
      lane = { lo: Math.min(a, b), len: Math.abs(b - a), right: b === a ? ours : b > a, back: to < from };
      spot = spotCode(a, f.us.code, f.them.code);
    }
    const used = num(d.timeUsed) ?? (num(d.startClock) !== null && num(d.endClock) !== null ? ((d.endQuarter || 0) - (d.startQuarter || 0)) * QUARTER + d.startClock - d.endClock : null);
    const plays = num(d.plays) || 0;

    const meta = [spot ? `From ${spot === "Midfield" ? "midfield" : spot}` : "", plays ? plural(plays, "play") : "No plays", plays && yards !== null ? `${yards} ${Math.abs(yards) === 1 ? "yd" : "yds"}` : "", used !== null && used > 0 ? clockText(used) : ""].filter(Boolean);
    const { name, tag } = driveName(d, kind, ours, note, { last: i === raw.length - 1, lead: us - them });
    const tos = !ours && d.ourTimeoutsUsed > 0 ? `You used ${plural(d.ourTimeoutsUsed, "timeout")}` : "";
    const mood = gainUs ? "good" : gainThem ? "bad" : LOST.has(kind) || kind === "fgMiss" ? (ours ? "bad" : "good") : "";
    return {
      ...base,
      extra: [tos, base.extra].filter(Boolean).join(" · "),
      kind,
      name,
      tag,
      meta: meta.join(" · "),
      yards,
      count: plays,
      used: used === null ? 0 : Math.max(0, used),
      lane,
      clock: num(d.startClock) === null ? "" : `${many ? `Q${d.startQuarter} ` : ""}${clockText(d.startClock)}`,
      points: gainUs ? `+${gainUs}` : gainThem ? `+${gainThem}` : "",
      scorer: gainUs ? f.us : gainThem ? f.them : null,
      after: dash(us, them),
      mood,
    };
  });
  // (A running score that doesn't reach the final one isn't shown.)
  if (us !== f.us.points || them !== f.them.points) for (const r of rows) r.after = "";
  return rows;
}

// What the live game adds to `f`.
export function contextOf(g) {
  if (!g) return null;
  const sit = g.situation;
  const sg = g.sitGame;
  const s = sit.start || {};
  const goal = sit.goal || {};
  const start = { us: num(sg.startUs) ?? num(s.us), them: num(sg.startThem) ?? num(s.them), clock: num(s.clock), quarter: num(s.quarter) || 4, los: num(s.los), down: num(s.down), togo: num(s.togo) };
  if (start.us === null || start.them === null || start.clock === null) return null;
  return {
    id: sit.id,
    card: situationCard(sit.id),
    goal: goal.kind || "win",
    target: num(goal.targetPoints) ?? 3,
    start,
    drives: (sg.over ? sg.over.drives : sg.drives) || [],
    snaps: g.snaps || [],
    finished: !!sg.over,
    cleared: !!(sg.over && sg.over.achieved),
  };
}

const ENDING = { td: "for a touchdown", fg: "and kicked a field goal", fgMiss: "before missing a field goal", punt: "before punting", downs: "before turning it over on downs", int: "before an interception", fumble: "before losing a fumble", safety: "before giving up a safety", clock: "before time ran out", expired: "before time ran out" };

// "What you did", as a sentence and a few figures.
export function yourSide(f, ctx, rows) {
  if (!ctx) return { text: [f.reason, f.summary ? `${f.summary[0].toUpperCase()}${f.summary.slice(1)}.` : ""].filter(Boolean).join(" "), facts: [] };
  const mine = rows.filter((r) => r.ours);
  const plays = mine.reduce((n, r) => n + r.count, 0);
  const yards = mine.reduce((n, r) => n + (r.yards || 0), 0);
  const time = mine.reduce((n, r) => n + r.used, 0);
  const scored = f.us.points - ctx.start.us;
  const allowed = f.them.points - ctx.start.them;
  const them = f.them.city || f.them.code;
  const s = ctx.start;
  const where = s.los === null ? "" : Math.round(s.los) === 50 ? " at midfield" : ` at ${spotWords(s.los).replace(/^Own/, "your own").replace(/^Opp/, "their")}`;
  let text = `You started ${standing(s.us - s.them)}${where}. `;
  const tds = mine.filter((r) => r.kind === "td").length;
  const fgs = mine.filter((r) => r.kind === "fg").length;
  const made = [tds ? plural(tds, "touchdown") : "", fgs ? plural(fgs, "field goal") : ""].filter(Boolean).join(" and ");
  const went = yards < 0 ? `lost ${plural(-yards, "yard")}` : `gained ${plural(yards, "yard")}`;
  const end = mine[mine.length - 1];
  if (!plays && !made) text += scored ? `Your side scored ${scored} without a snap.` : "You didn't run a play.";
  else if (mine.length === 1) {
    const how = end.name === "Ran out the clock" ? "and ran out the clock" : end.name === "Half ran out" ? "before the half ran out" : ENDING[end.kind] || "";
    text += `${plays ? `Your drive ${went} in ${plural(plays, "play")} ${how}`.trim() : `You ${how.replace(/^and /, "") || "scored"}`}.`;
  } else text += `You ${went} on ${plural(plays, "play")} over ${plural(mine.length, "drive")}${made ? `, with ${made}` : ", without a score"}.`;
  if (allowed > 0) text += ` ${them} added ${allowed}.`;
  else if (rows.some((r) => !r.ours)) text += ` ${them} added nothing.`;
  return {
    text,
    facts: [
      { label: "Scored", value: String(scored) },
      { label: "Allowed", value: String(allowed) },
      { label: "Drive yds", value: String(yards) },
      { label: "Possession", value: clockText(time) },
    ],
  };
}

const TIERS = [["dime", "Dime"], ["plus", "Plus"], ["even", "Expected"], ["minus", "Minus"], ["danger", "Danger"], ["none", "Not graded"]];

export function tierTally(snaps) {
  return TIERS.map(([tier, name]) => ({ tier, name, n: snaps.filter((x) => x.tier === tier).length })).filter((t) => t.n);
}

// The snaps worth a second look under a short drive chart: the best and the
// worst graded, or the last ones when none stands out.
export function keySnaps(snaps, raw, room) {
  const all = snaps.map((x, i) => {
    const s = raw && raw[i];
    const g = num(s && s.grade && s.grade.play);
    const y = num(s && s.result && s.result.yards) || 0;
    return { i, g, weight: g === null ? null : g * 1000 + (g < 0 ? -y : y) };
  });
  if (room <= 0) return { title: "", at: [] };
  if (all.length <= room) return { title: all.length === 1 ? "Your snap" : "Your snaps", at: all.map((x) => x.i) };
  const graded = all.filter((x) => x.g !== null).sort((a, b) => b.weight - a.weight);
  if (!graded.length) return { title: room === 1 ? "Last snap" : "Last snaps", at: all.slice(-room).map((x) => x.i) };
  const picked = [];
  let hi = 0;
  let lo = graded.length - 1;
  while (picked.length < room && hi <= lo) {
    picked.push(graded[hi++]);
    if (picked.length < room && hi <= lo) picked.push(graded[lo--]);
  }
  return { title: room === 1 ? "Best snap" : "Key snaps", at: picked.map((x) => x.i).sort((a, b) => a - b) };
}

function snapWhere(x) {
  const sc = x && x.scenario;
  if (!sc) return "";
  const clock = typeof sc.clock === "string" ? sc.clock : num(sc.clock) !== null ? clockText(sc.clock) : "";
  if (x.twoPt || sc.isTwoPt) return ["2-pt try", clock].filter(Boolean).join(" · ");
  const down = num(sc.down) && num(sc.togo) !== null && num(sc.los) !== null ? downWords(sc.down, sc.togo, sc.los) : "";
  return [down, clock].filter(Boolean).join(" · ");
}

// ------------------------------------------------------------ drawing

const EMBLEM = {
  good: "M8 4h8v6a4 4 0 01-8 0zM8 6H4.5a3.5 3.5 0 003.7 4M16 6h3.5a3.5 3.5 0 01-3.7 4M12 14v4M8 20h8",
  even: "M6 9h12M6 15h12",
  short: "M12 4a8 8 0 100 16 8 8 0 000-16zM12 8v4l3 2",
  bad: "M7 7l10 10M17 7L7 17",
};
const emblem = (tone) => h("span", { class: "sf-emblem", "aria-hidden": "true" }, svg("svg", { class: "qm-icon", viewBox: "0 0 24 24" }, svg("path", { d: EMBLEM[tone] || EMBLEM.bad })));

function board(f, ctx) {
  const lead = f.us.points - f.them.points;
  const half = ctx && ctx.goal === "score_half";
  const moved = !!ctx && (f.us.points !== ctx.start.us || f.them.points !== ctx.start.them);
  const side = (t, who) => {
    const edge = who === "us" ? lead : -lead;
    const gained = moved ? t.points - ctx.start[who] : null;
    return h(
      "div",
      { class: "sf-side", "data-side": who, "data-edge": edge > 0 ? "up" : edge < 0 ? "down" : "level", vars: wearVars(t) },
      h("div", { class: "sf-team" }, h("span", { class: "sf-code", text: t.code }), h("span", { class: "sf-city" }, h("span", { text: t.city }), who === "us" ? h("i", { text: "You" }) : null)),
      h("div", { class: "sf-pts" }, h("b", { text: String(t.points) }), gained === null ? null : h("small", { text: `+${gained} since start` }))
    );
  };
  const mid = h("div", { class: "sf-mid" }, h("b", { text: half ? "Half" : "Final" }), ctx ? h("small", {}, h("span", { text: "Started" }), h("strong", { text: dash(ctx.start.us, ctx.start.them) })) : null);
  return h("div", { class: "sf-board", role: "group", "aria-label": `You, ${f.us.city} ${f.us.points}. ${f.them.city} ${f.them.points}.` }, side(f.us, "us"), mid, side(f.them, "them"));
}

function line(f, words, rows, ctx) {
  const read = h(
    "div",
    { class: "sf-read", "data-tone": f.gradeTone, "data-none": f.grade === null ? "" : null },
    f.grade === null ? null : h("b", { text: f.grade }),
    h("span", { class: "sf-read-words" }, h("small", { text: "Read & clock grade" }), h("span", { class: "sf-band" }, f.band, words.best ? h("em", { "data-fresh": words.fresh ? "" : null, text: words.best }) : null))
  );
  // (Four figures mean nothing was thrown.)
  let list = f.snaps.length && !(ctx && rows.length && f.stats.length < 5) ? f.stats : [];
  // With no passes to count, what the drives came to.
  if (!list.length && ctx && rows.length) {
    const mine = rows.filter((r) => r.ours);
    list = [
      { label: "Drives", value: String(mine.length) },
      { label: "Plays", value: String(mine.reduce((n, r) => n + r.count, 0)) },
      { label: "Drive yds", value: String(mine.reduce((n, r) => n + (r.yards || 0), 0)) },
      { label: "Possession", value: clockText(mine.reduce((n, r) => n + r.used, 0)) },
    ];
  }
  return h("div", { class: "sf-line" }, read, list.length ? h("dl", { class: "sf-stats" }, list.map((s) => h("div", {}, h("dt", { text: s.label }), h("dd", { text: s.value })))) : null);
}

const pct = (v) => `${Math.round(v * 10) / 10}%`;

function driveChart(f, rows, ctx) {
  const charted = rows.some((r) => r.lane);
  const ruler = charted
    ? h(
        "div",
        { class: "sf-ruler", "aria-hidden": "true" },
        h("span", { class: "sf-ruler-a", text: "Clock" }),
        h("span", { class: "sf-ruler-b", text: "Drive" }),
        h("span", { class: "sf-ruler-c" }, h("i", { text: f.us.code, vars: wearVars(f.us) }), h("span", {}, [20, 50, 20].map((n, i) => h("b", { vars: { "--x": pct([20, 50, 80][i]) }, text: String(n) }))), h("i", { text: f.them.code, vars: wearVars(f.them) })),
        h("span", { class: "sf-ruler-d", text: rows.some((r) => r.after) ? "Score" : "" })
      )
    : null;
  const list = h(
    "ol",
    { class: "sf-drives", "data-few": rows.length <= 3 ? "" : null, "data-plain": charted ? null : "" },
    rows.map((r, i) =>
      h(
        "li",
        { vars: { ...wearVars(r.team), "--i": String(Math.min(i, 8)) }, "data-ours": r.ours ? "" : null, "data-mood": r.mood || null },
        charted ? h("span", { class: "sf-clock", text: r.clock }) : null,
        h(
          "div",
          { class: "sf-drive" },
          teamTag(r.team),
          h("div", { class: "sf-drive-words" }, h("p", {}, h("b", { text: r.name }), r.tag ? h("em", { text: r.tag }) : null), r.meta ? h("small", {}, charted && r.clock ? h("span", { class: "sf-clock-in", text: `${r.clock} · ` }) : null, r.meta) : null, r.extra ? h("small", { class: "sf-extra", text: r.extra }) : null)
        ),
        charted
          ? h(
              "div",
              { class: "sf-lane", "aria-hidden": "true" },
              r.lane ? h("div", { class: "sf-lane-in" }, h("i", { class: "sf-run", "data-dir": r.lane.right ? "r" : "l", "data-still": r.lane.len < 1 ? "" : null, "data-back": r.lane.back ? "" : null, vars: { "--x": pct(r.lane.lo), "--w": pct(r.lane.len) } })) : null
            )
          : null,
        h("div", { class: "sf-got" }, r.points ? h("strong", { text: r.points }) : null, r.after ? h("small", { text: r.after }) : null)
      )
    )
  );
  return h("div", { class: "sf-chart", "data-few": rows.length <= 3 ? "" : null, vars: { "--za": f.us.wash || f.us.color, "--zb": f.them.wash || f.them.color } }, ruler, list, ctx && rows.length <= 3 ? keyRows(f, ctx, rows.length === 3 ? 1 : 2) : null);
}

function snapRows(f, ctx) {
  const tally = tierTally(f.snaps);
  const strip =
    f.snaps.length > 1
      ? h(
          "div",
          { class: "sf-tally" },
          h("div", { class: "sf-tally-bar", "aria-hidden": "true" }, f.snaps.slice(0, 80).map((x) => h("i", { "data-tier": x.tier }))),
          h("p", {}, tally.map((t) => h("span", { "data-tier": t.tier }, h("b", { text: String(t.n) }), ` ${t.name}`)))
        )
      : null;
  return h(
    "div",
    { class: "sf-snapwrap" },
    strip,
    h("ol", { class: "sf-snaps" }, f.snaps.map((x, i) => snapItem(x, i, ctx)))
  );
}

function keyRows(f, ctx, room) {
  const k = keySnaps(f.snaps, ctx.snaps, room);
  if (!k.at.length) return null;
  return h("div", { class: "sf-keys" }, h("h3", { text: k.title }), h("ol", { class: "sf-snaps" }, k.at.map((i) => snapItem(f.snaps[i], i, ctx))));
}

function snapItem(x, i, ctx) {
  const raw = ctx && ctx.snaps[i];
  const where = snapWhere(raw);
  const r = (raw && raw.result) || {};
  const mood = !raw ? null : raw.twoPt ? (raw.twoPt.good ? "good" : "bad") : r.td ? "good" : r.kind === "int" || r.kind === "penalty" || r.turnover ? "bad" : null;
  const sub = [where, x.coverage ? `vs ${x.coverage}` : ""].filter(Boolean).join(" · ");
  const label = x.label && !x.outcome.toLowerCase().startsWith(x.label.toLowerCase()) ? x.label : "";
  return h(
    "li",
    { "data-tier": x.tier, "data-mood": mood },
    h("span", { class: "sf-n", text: String(x.n) }),
    grade(x.grade, x.tier),
    h("div", { class: "sf-snap" }, h("p", {}, h("b", { text: x.play }), sub ? h("small", { text: sub }) : null), x.why ? h("p", { class: "sf-why", text: x.why }) : null),
    h("div", { class: "sf-out" }, h("p", {}, h("b", { text: x.outcome })), label ? h("small", { text: label }) : null)
  );
}

function versus(f, ctx, rows) {
  const mine = yourSide(f, ctx, rows);
  const need = ctx && ctx.card ? ctx.card.need : "";
  const met = f.tone === "good";
  return h(
    "div",
    { class: "sf-versus" },
    h(
      "div",
      { class: "sf-pair" },
      h(
        "section",
        { class: "sf-mine" },
        h("h2", { text: "What you did" }),
        need ? h("p", { class: "sf-goal", "aria-label": `Goal ${met ? "met" : "missed"}: ${need}` }, icon(met ? "check" : "close"), h("span", { text: need })) : h("p", { class: "sf-when", text: `${f.us.code} ${dash(f.us.points, f.them.points)} ${f.them.code}` }),
        h("p", { class: "sf-prose", text: mine.text }),
        mine.facts.length ? h("dl", { class: "sf-facts", "aria-label": "Your numbers" }, mine.facts.map((s) => h("div", {}, h("dt", { text: s.label }), h("dd", { text: s.value })))) : null
      ),
      h("section", { class: "sf-theirs" }, h("h2", { text: "In the real game" }), h("p", { class: "sf-when", text: f.real.head }), h("p", { class: "sf-prose", text: f.real.text }))
    )
  );
}

// Where the comparison sits beside the recap. The stylesheet uses the same query.
const WIDE = "(min-width: 1100px) and (min-height: 521px)";

// A shorter face for a crowded row of buttons on a phone.
function brief(b, words) {
  b.setAttribute("aria-label", b.textContent);
  b.append(h("span", { class: "sf-brief", "aria-hidden": "true", text: words }));
  return b;
}

// `f` with the team codes the situation itself uses, as the score bug and
// the real game's account do.
export function ownCodes(f, sit) {
  const us = { ...f.us, code: sit.offense || f.us.code };
  const them = { ...f.them, code: sit.defense || f.them.code };
  return { ...f, us, them, drives: f.drives.map((d) => ({ ...d, team: d.ours ? us : them })) };
}

export function situationFinalScreen(given, { again, another, daily, menu, info = null, next = null }) {
  let f = given;
  let g = null;
  let ctx = null;
  let rows = null;
  try {
    g = gameBehind(f, info);
    ctx = contextOf(g);
    if (ctx) f = ownCodes(f, g.situation);
    rows = driveRows(f, ctx);
  } catch (e) {
    console.warn(e);
    f = given;
    ctx = null;
    rows = driveRows(f, null);
  }
  const cleared = ctx ? ctx.cleared : f.tone === "good";
  const rec = ctx && ctx.finished && ctx.id ? recordOnce(g.sitGame, ctx.id, { cleared, grade: f.grade, day: info.dateKey }) : null;
  const words = recordWords(rec, cleared, f.grade);
  const v = verdictWords(f, ctx);
  const cards = situations();
  const done = rec ? cards.filter((c) => clearedIn(rec.all, c.id)).length : 0;

  // The verdict.
  const hero = h(
    "div",
    { class: "sf-hero" },
    h("div", { class: "sf-light", "aria-hidden": "true" }, h("i"), h("i"), h("i")),
    h("div", { class: "sf-verdict" }, emblem(f.tone === "even" && ctx && ctx.goal === "score_half" ? "short" : f.tone), h("h1", { text: v.head }), words.tries ? h("span", { class: "sf-tries", text: words.tries }) : null),
    board(f, ctx),
    h("p", { class: "sf-say" }, h("b", { text: v.say }), v.more ? h("span", { class: "sf-more", text: ` ${v.more}` }) : null),
    line(f, words, rows, ctx)
  );

  // The recap.
  const parts = [];
  if (rows.length) parts.push({ id: "drives", name: "Possessions", count: rows.length, el: () => driveChart(f, rows, ctx) });
  // (Both tabs stay, so the recap reads the same after every game.)
  if (f.snaps.length || rows.length) parts.push({ id: "snaps", name: "Snaps", count: f.snaps.length, el: () => (f.snaps.length ? snapRows(f, ctx) : h("p", { class: "sf-prose sf-none", text: "No snaps were played." })) });
  const drawn = new Map();
  const partEl = (p) => drawn.get(p.id) || drawn.set(p.id, p.el()).get(p.id);
  const body = h("div", { class: "sf-part" }, parts.length ? partEl(parts[0]) : h("p", { class: "sf-prose sf-none", text: "No plays were run." }));
  const box = scroller("sf-scroll", body);
  const cmp = f.real ? scroller("sf-cmp-in", versus(f, ctx, rows)) : null;

  // Narrow screens reach the comparison by a tab; wide ones show it beside.
  // Beside a single list it simply follows.
  const list = cmp && parts.length > 1 ? [...parts, { id: "real", name: "Real game" }] : parts;
  const wide = () => typeof matchMedia === "function" && matchMedia(WIDE).matches;
  let shown = parts.length ? parts[0].id : "";
  const lower = h("div", { class: "sf-lower", "data-view": shown || "none", "data-cmp": cmp ? (list === parts ? "inline" : "tab") : null });
  const pick = (id) => {
    lower.dataset.view = id;
    const p = parts.find((x) => x.id === id);
    if (p) {
      shown = id;
      body.replaceChildren(partEl(p));
      box.scrollTop = 0;
      requestAnimationFrame(box.sync);
    }
    if (cmp) requestAnimationFrame(cmp.sync);
    // On an upright phone the whole page scrolls: keep the tabs in reach.
    if (main.scrollHeight > main.clientHeight + 1) {
      const over = lower.getBoundingClientRect().top - main.getBoundingClientRect().top;
      if (over < 0) main.scrollTop += over;
    }
  };
  const bar = list.length > 1 ? tabs(list, list[0].id, pick, "Game recap") : null;
  const turn = (d) => {
    const open = wide() ? parts : list;
    if (open.length < 2) return;
    const at = open.findIndex((p) => p.id === (wide() ? shown : bar.at));
    const to = open[(Math.max(0, at) + d + open.length) % open.length];
    cue("tab");
    bar.set(to.id);
    pick(to.id);
  };
  // Widened past the point where the comparison has a tab of its own.
  const room = bar && list !== parts && typeof matchMedia === "function" ? matchMedia(WIDE) : null;
  const widened = () => {
    if (room.matches && bar.at === "real") {
      bar.set(shown);
      lower.dataset.view = shown;
    }
  };
  if (room) room.addEventListener("change", widened);
  const head = bar ? bar.el : parts.length ? h("h2", { class: "sf-only", text: parts[0].name }) : null;
  const recap = h("div", { class: "sf-recap" }, head, box);
  lower.append(recap);
  if (cmp) lower.append(h("div", { class: "sf-cmp" }, cmp));

  // What next.
  const onward = cleared && next && ctx ? nextSituation(cards, ctx.id, rec ? rec.all : {}) : null;
  const goOn = onward ? () => next(onward.id) : again;
  const acts = [
    onward
      ? button({ kind: "primary", nav: "next", glyph: "play", sound: "start", hint: "Space", cls: "sf-next", "aria-label": `Next situation: ${onward.name}`, go: goOn }, h("span", { class: "sf-next-words" }, h("small", { text: "Next situation" }), h("span", { class: "qm-btn-label", text: onward.name })))
      : null,
    onward ? brief(button({ label: "Play it again", nav: "again", glyph: "restart", sound: "start", go: again }), "Replay") : button({ label: cleared ? "Play it again" : "Try again", kind: "primary", nav: "again", glyph: "restart", sound: "start", hint: "Space", go: again }),
    brief(button({ label: "Another situation", nav: "situations", go: another }), "Situations"),
    brief(button({ label: "Today's five", nav: "daily", sound: "start", go: daily }), "Daily"),
    button({ label: "Menu", nav: "menu", kind: "ghost", sound: "back", go: menu }),
  ].filter(Boolean);

  const top = h(
    "header",
    { class: "sf-top" },
    mark(),
    h("p", { class: "sf-where" }, h("b", { text: f.title || "" }), f.event ? h("span", { text: f.event }) : null),
    rec && done ? h("p", { class: "sf-total", vars: { "--got": pct((done / cards.length) * 100) } }, h("span", {}, h("b", { text: `${done}/${cards.length}` }), " cleared"), h("i", { "aria-hidden": "true" })) : null
  );
  const main = h("div", { class: "sf-main" }, top, h("div", { class: "sf-stage" }, hero, lower));
  const el = h(
    "section",
    { class: "qm-screen qm-final-situation sf", "data-tone": f.tone, "aria-label": "Situation result", vars: { ...wearVars(f.us, "--a"), ...wearVars(f.them, "--b") } },
    // (The game's sound knows an end screen by this class.)
    h("i", { class: "sit-summary", hidden: true }),
    main,
    h("footer", { class: "sf-foot" }, h("div", { class: "sf-acts", "data-nav-list": "x", "data-many": onward ? "" : null }, acts), legend([[["←", "→"], "Move"], [["↑", "↓"], "Scroll"], bar ? [["Q", "E"], "Tab"] : null, ["Esc", "Menu"]]))
  );

  const scrolls = (e) => !!e && e.clientHeight > 0 && e.scrollHeight - e.clientHeight > 1 && /auto|scroll/.test(getComputedStyle(e).overflowY);
  const target = () => (scrolls(main) ? main : scrolls(lower) ? lower : lower.dataset.view === "real" && !wide() ? cmp : scrolls(box) ? box : scrolls(cmp) ? cmp : scrolls(hero) ? hero : box);
  const toTab = () => {
    const t = bar && bar.el.querySelector(`[data-tab="${wide() ? shown : bar.at}"]`);
    if (!t) return false;
    t.focus({ preventScroll: true });
    cue("move");
    return true;
  };

  return {
    id: "final-situation",
    el,
    guard: 450,
    still: true,
    first: () => acts[0],
    go: goOn,
    gone: () => room && room.removeEventListener("change", widened),
    back: () => (cue("back"), menu()),
    tab: bar ? turn : null,
    box,
    keys(ev, code, focus) {
      if (focus && bar && bar.el.contains(focus)) {
        if (code === "ArrowDown") {
          ev.preventDefault();
          acts[0].focus({ preventScroll: true });
          cue("move");
          return true;
        }
        if (code === "ArrowLeft" || code === "ArrowRight") {
          const open = [...bar.el.children].filter((b) => b.getClientRects().length);
          const to = open[open.indexOf(focus) + (code === "ArrowLeft" ? -1 : 1)];
          ev.preventDefault();
          if (to) {
            to.focus({ preventScroll: true });
            cue("move");
          }
          return true;
        }
        if (code === "ArrowUp") {
          ev.preventDefault();
          return true;
        }
        return false;
      }
      const t = target();
      // Up from the top of the recap reaches its tabs.
      if (code === "ArrowUp" && bar && (!scrolls(t) || t.scrollTop <= 0)) {
        ev.preventDefault();
        toTab();
        return true;
      }
      // The comparison scrolls along once the recap has reached its end.
      if (t === box && code === "ArrowDown" && scrolls(cmp) && box.scrollTop + box.clientHeight >= box.scrollHeight - 1) return scrollKeys(cmp)(ev, code);
      if ((code === "PageUp" || code === "PageDown") && bar) return false;
      return scrollKeys(t)(ev, code);
    },
  };
}
