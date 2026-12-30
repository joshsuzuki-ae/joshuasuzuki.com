// The end of the Daily: the grade against the day's best possible, each snap
// against its own ceiling, and where the day sits among the ones before it.
import { h, icon, button, link, mark, over, chip, stats, teamTag, legend, scroller, scrollKeys, countUp } from "./kit.js";
import { cue } from "./bridge.js";
import { press, spoken, copyButton, shareBox } from "./parts.js";
import { focusOn, reveal } from "./nav.js";
import { dailyFinal, finalActs, history, matchup, playGrade, plural, toneOf, tier, downWords, spotWords, situationCount } from "./model.js";
import { BANDS, TIER_LABEL, tierOf } from "../../../js/sim/grading.js";
import { dailyNumber } from "../../../js/sim/game.js";
import { outcomeOf, reasonOf, breakdownOf, tidy, screenMore } from "../hud/result-model.js";
import { momentCard, momentTag } from "../daily-moment/menu.js";

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const one = (v) => v.toFixed(1);
const pct = (v) => `${Math.max(0, Math.min(100, v)).toFixed(1)}%`;
const str = (v) => (typeof v === "string" ? v.trim() : "");
const list = (v) => (Array.isArray(v) ? v : []);
const safely = (fn, or = null) => {
  try {
    return fn();
  } catch {
    return or;
  }
};
const signedOne = (v) => `${v > 0 ? "+" : v < 0 ? "-" : ""}${one(Math.abs(v))}`;

// ------------------------------------------------------------ what it says

// Which look the day wears.
export function dayLook(f) {
  if (num(f.grade) === null) return "none";
  if (f.perfect) return "perfect";
  return f.grade >= 80 ? "great" : f.grade >= 70 ? "good" : f.grade >= 60 ? "even" : "poor";
}

// How close the grade came to the day's best possible.
export function closeness(f) {
  if (num(f.grade) === null || num(f.best) === null) return null;
  const gap = Math.max(0, Math.round((f.best - f.grade) * 10) / 10);
  if (f.perfect) return { gap: 0, big: "Best possible", say: "Every play earned all it was worth." };
  if (gap === 0) return { gap, big: "Level", say: `with today's best possible, ${one(f.best)}` };
  return { gap, big: one(gap), say: gap <= 5 ? "short of the best possible" : "below the best possible", near: gap <= 5 };
}

// The game behind `f`, when `info` holds that same game.
export function gameOf(f, info) {
  const g = info && info.game;
  if (!g || !Array.isArray(g.snaps) || g.snaps.length !== f.snaps.length) return null;
  const same = safely(() => dailyFinal(g, (g.options && g.options.dateKey) || info.dateKey));
  if (!same) return null;
  const key = (x) => JSON.stringify([x.over, x.book, x.grade, x.best, x.replay, x.kept, x.stats, x.snaps]);
  return key(same) === key(f) ? g : null;
}

const LEFT_POCKET = /^Right time to leave: |^You left a clean pocket at | s from you when you left at |on the move/;

// What the result card's wording needs of a snap that is over.
function seen(x) {
  const g = x.grade || {};
  const sc = x.scenario || {};
  const hit = list(g.film).find((r) => r && r.thrown);
  const id = hit ? hit.id : x.result && (x.result.kind === "complete" || x.result.kind === "penalty") ? x.result.catcher : null;
  const row = id && list(g.everyThrow).find((r) => r && r.id === id);
  const label = (hit && hit.label) || (row && row.label) || "";
  const moving = /on the move/.test(str(g.why)) || list(g.notes).some((n) => LEFT_POCKET.test(str(n)));
  return {
    togo: num(sc.togo) ?? undefined,
    los: num(sc.los) ?? undefined,
    throwInfo: id ? { targetId: id, t: num(g.timeToThrow) } : null,
    byId: id ? { [id]: { label } } : {},
    setup: { scramble: moving },
    scramble: moving ? {} : null,
  };
}

// The fuller story of one snap, or null when nothing more was kept.
export function snapDetail(x) {
  const g = (x && x.grade) || {};
  if (!str(g.why) && !list(g.notes).length && !g.best && !g.checks) return null;
  return safely(() => {
    const s = seen(x);
    const entry = { ...x, grade: { ...g, notes: list(g.notes).filter((n) => typeof n === "string") } };
    const reason = reasonOf(s, entry);
    const out = outcomeOf(s, entry);
    const { sections } = breakdownOf(s, entry);
    const flag = screenMore(s, entry);
    const tags = [];
    const facts = [];
    const notes = [];
    let answer = null;
    let reads = [];
    let key = "";
    const tag = (v) => v && v.text && !tags.some((t) => t.text === v.text) && tags.push({ text: v.text, tone: v.tone || "" });
    const note = (n) => str(n) && !notes.includes(n) && notes.push(n);
    for (const sec of sections) {
      tag(sec.verdict);
      tag(sec.timing);
      if (sec.schedule) tag({ text: sec.schedule, tone: "good" });
      for (const st of list(sec.stats)) facts.push(st);
      note(sec.why);
      note(sec.basis);
      if (sec.id === "reads") {
        const lead = sec.rows.find((r) => r.lead);
        if (lead) answer = { title: lead.tag || "Answer", who: lead.who, route: lead.route, at: lead.odds ? lead.odds[4].replace(/s$/, " s") : lead.at || "", worth: lead.worth || "", hit: lead.thrown };
        // (The answer's calls come with the reads when it is folded into them.)
        note(sec.calls);
        if (sec.hasOpen) reads = sec.rows.filter((r) => r.open).map((r) => ({ who: r.who, route: r.route, word: r.open.word, fill: r.open.fill, thrown: r.thrown }));
      }
      const a = sec.answer;
      if (a) {
        const r = a.rows[0];
        answer = { title: a.lead || a.title.replace(/^The answers?$/, "Answer"), who: r ? r.who : "", route: r ? r.route : "", at: r ? r.at : "", worth: r ? r.worth : "", hit: r ? r.hit : false };
        if (a.calls) note(a.calls);
        list(a.notes).forEach(note);
      }
      if (sec.id === "defense") {
        if (sec.disguised) tag({ text: "Disguised", tone: "warn" });
        key = sec.key;
      }
      list(flag && sec.id === "screen" ? flag.notes : sec.notes).forEach(note);
    }
    for (const t of out.tags) if (!flag || t.tone !== "warn") tag(t);
    if (!reason.link && !tags.length && !facts.length && !answer && !notes.length && !reads.length && !key) return null;
    return { link: (flag ? flag.link : reason.link) || "", tags, facts: facts.slice(0, 4), answer, notes: notes.slice(0, 3), reads: reads.slice(0, 5), key };
  });
}

// Each snap against its own ceiling, with the best and the costliest marked.
export function snapCards(f, game = null) {
  const cards = f.snaps.map((row, i) => {
    const x = game ? game.snaps[i] : null;
    const parsed = Number.parseFloat(row.grade);
    const play = x ? num(x.grade && x.grade.play) : num(parsed);
    const top = x && play !== null ? num(x.grade.ceiling) : null;
    const ceiling = top === null ? null : Math.max(top, play);
    const r = (x && x.result) || {};
    const sc = x && x.scenario;
    const where = sc && num(sc.down) !== null && num(sc.togo) !== null && num(sc.los) !== null ? safely(() => `${downWords(sc.down, sc.togo, sc.los)} · ${spotWords(sc.los)}`, "") : "";
    const more = x ? snapDetail(x) : null;
    return {
      ...row,
      value: play,
      ceiling,
      left: ceiling === null ? null : ceiling - play,
      full: ceiling !== null && play >= ceiling,
      yards: num(r.yards) || 0,
      where,
      ...momentCard(x),
      // (A resumed snap keeps its reason here alone.)
      why: tidy(row.why) || "",
      more,
      call: "",
    };
  });
  const graded = cards.filter((c) => c.value !== null);
  if (graded.length < 2) return cards;
  const best = [...graded].sort((a, b) => b.value - a.value || (a.left ?? 0) - (b.left ?? 0) || b.yards - a.yards || a.n - b.n)[0];
  const worst = Math.min(...graded.map((c) => c.value));
  const cost = (c) => (c.left === null ? Math.max(0, -c.value) : c.left);
  const costly = [...graded].sort((a, b) => cost(b) - cost(a) || a.value - b.value || a.yards - b.yards || a.n - b.n)[0];
  const tied = graded.every((c) => cost(c) === cost(costly));
  if (cost(costly) > 0 && !tied) costly.call = "costly";
  if (best.value > worst && best.value > 0 && !best.call) best.call = "best";
  return cards;
}

const DAY_MS = 86400000;
const dayAt = (k) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(k || "");
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
};

// Today among the days before it. Null until there is an earlier day.
export function standing(f, prefs, dateKey, most = 7) {
  if (!prefs || !prefs.daily || dayAt(dateKey) === null) return null;
  const past = history(prefs, dateKey, Infinity);
  const gradeOf = (k) => num(prefs.daily[k] && prefs.daily[k].grade);
  const before = past.recent.filter((d) => d.key < dateKey);
  if (!before.length) return null;
  const today = past.recent.find((d) => d.key === dateKey);
  // A replay is measured by the result that was kept.
  const mine = f.replay ? (today ? gradeOf(dateKey) : null) : num(f.grade);
  const earlier = before.map((d) => ({ ...d, grade: gradeOf(d.key) })).filter((d) => d.grade !== null);
  const prior = earlier.length ? Math.max(...earlier.map((d) => d.grade)) : null;
  const recent = earlier.slice(0, 5);
  const avg = recent.length ? recent.reduce((s, d) => s + d.grade, 0) / recent.length : null;
  let streak = 1;
  let at = dayAt(dateKey);
  for (const d of before) {
    if (at - dayAt(d.key) !== DAY_MS) break;
    streak++;
    at -= DAY_MS;
  }
  const record = !f.replay && mine !== null && prior !== null && mine > prior;
  const diff = mine !== null && avg !== null ? Math.round((mine - avg) * 10) / 10 : null;
  const days = before.slice(0, most - 1).reverse().map((d) => ({ label: d.date, grade: gradeOf(d.key), text: d.text, tone: d.tone, now: false }));
  days.push({ label: "Today", grade: mine, text: mine === null ? "–" : one(mine), tone: toneOf(mine), now: true });
  return {
    record,
    streak,
    best: prior === null && mine === null ? null : one(Math.max(prior ?? -Infinity, mine ?? -Infinity)),
    prior: prior === null ? null : one(prior),
    diff,
    diffText: diff === null ? "" : signedOne(diff),
    over: recent.length === 1 ? `vs ${recent[0].date}` : `vs ${recent.length}-day avg`,
    days,
  };
}

// The marks in the text that gets copied, as tiers.
const MARKS = { "\u{1F7E2}": "dime", "\u{1F535}": "plus", "\u26AA": "even", "\u{1F7E1}": "minus", "\u{1F534}": "danger", "\u2796": "none" };
export function shareParts(text) {
  const lines = str(text).split("\n").map((l) => l.trim()).filter(Boolean);
  if (lines.length < 2) return null;
  const marks = [...lines[1]].map((c) => MARKS[c]).filter(Boolean);
  return { title: lines[0].replace(/^.*?First Person\s*/, ""), marks, line: lines.slice(marks.length ? 2 : 1).join(" · ") };
}

// ------------------------------------------------------------ drawing

const span = (cls, text, more) => h("span", { class: cls, text, ...more });
const div = (cls, ...kids) => h("div", { class: cls }, ...kids);
const TONE = { good: "good", warn: "warn", bad: "bad" };

function gauge(f, near) {
  const got = Math.max(0, Math.min(100, f.grade));
  const best = Math.max(got, Math.min(100, f.best));
  const side = best > 72 ? "end" : best < 28 ? "start" : "mid";
  return h(
    "div",
    { class: "dsum-gauge", "aria-hidden": "true", vars: { "--got": pct(got), "--best": pct(best) } },
    div("dsum-flag", h("span", { "data-side": side }, h("small", { text: "Best possible" }), h("b", { text: one(f.best) }))),
    div("dsum-track", near.gap > 0 ? h("em", { class: "dsum-gap" }) : null, h("i", { class: "dsum-fill" }), BANDS.filter(([lo]) => lo > 0).map(([lo]) => h("u", { vars: { "--at": pct(lo) } }))),
    h("b", { class: "dsum-pin" }),
    div("dsum-scale", [0, 50, 70, 90].map((v) => h("span", { text: String(v), vars: { "--at": pct(v) } })))
  );
}

function hero(f, look, near, cards, past) {
  const n = look === "none" ? h("span", { class: "dsum-num dsum-blank", "aria-hidden": "true" }, icon("list")) : span("dsum-num", f.text);
  const graded = cards.filter((c) => c.ceiling !== null);
  const full = graded.filter((c) => c.full).length;
  const badge = look === "perfect" ? h("span", { class: "dsum-badge" }, icon("trophy"), "Perfect day") : past && past.record ? h("span", { class: "dsum-badge" }, icon("trophy"), "Personal best") : null;
  const kicker = div("dsum-kicker", f.replay ? h("span", { class: "dsum-badge dsum-badge-replay" }, icon("restart"), "Replay grade") : over("Your grade"), badge);
  const title = `${f.replay ? "Replay: " : ""}${f.text}, ${f.band}`;
  const el = div(
    "dsum-hero",
    h("i", { class: "dsum-glow", "aria-hidden": "true" }),
    kicker,
    h(
      "div",
      { class: "dsum-score", "data-wide": f.text.length > 4 ? "" : null },
      h("h1", { "aria-label": title }, n, span("dsum-band", f.band)),
      look === "none"
        ? h("p", { class: "dsum-near", text: cards.length ? "None of today's snaps had a quarterback decision to grade." : "No snaps were played." })
        : near
          ? h("p", { class: "dsum-near", "data-near": near.near ? "" : null }, h("b", { text: near.big }), " ", h("span", { text: near.say }))
          : null
    ),
    near ? gauge(f, near) : null,
    near && !f.perfect ? h("p", { class: "dsum-tally" }, graded.length ? [h("b", { text: `${full} of ${graded.length}` }), ` ${graded.length === 1 ? "snap" : "snaps"} at full value`] : null, h("span", { class: "qm-sr", text: ` Best possible today: ${one(f.best)}.` })) : null,
    f.kept ? h("p", { class: "qm-final-kept" }, icon("info"), h("span", { text: f.kept })) : null
  );
  return { el, n };
}

function pastView(p, f) {
  if (!p) return null;
  const cell = (label, value, tone) => h("div", { "data-tone": tone || null }, h("dt", { text: label }), h("dd", { text: value }));
  const cells = [
    p.record ? cell("Previous best", p.prior) : p.best !== null ? cell("Personal best", p.best) : null,
    p.diff !== null ? cell(p.over, p.diffText, p.diff > 0 ? "good" : p.diff < 0 ? "bad" : "") : null,
    p.streak > 1 ? cell("Streak", plural(p.streak, "day")) : null,
  ].filter(Boolean);
  const said = p.days.map((d) => `${d.label} ${d.text}`).join(", ");
  return h(
    "section",
    { class: "dsum-past", "aria-label": f.replay ? "Your kept results" : "Your recent days" },
    div("dsum-past-head", over(f.replay ? "Your kept results" : "Your recent days"), p.record && f.perfect ? chip("Personal best", "hot") : null),
    div(
      "dsum-past-body",
      h("div", { class: "dsum-bars", role: "img", "aria-label": said }, p.days.map((d, i) => h("span", { "data-tone": d.tone, "data-now": d.now ? "" : null, title: `${d.label}: ${d.text}`, vars: { "--v": pct(Math.max(8, d.grade ?? 0)), "--i": String(i) } }, h("i")))),
      h("dl", { class: "dsum-cells" }, cells)
    )
  );
}

function shareView(f, text, copy, out) {
  const parts = shareParts(text);
  const marks = parts && parts.marks.length ? parts.marks : f.replay ? [] : f.snaps.map((x) => tier(x.tier));
  const line = parts ? parts.line : f.replay ? "" : [f.grade === null ? "" : `Grade ${f.text}`, `${f.stats[f.stats.length - 1].value} rating`].filter(Boolean).join(" · ");
  return div(
    "dsum-share",
    div(
      "dsum-share-card",
      div("dsum-share-head", over(f.replay ? "Share your kept result" : "Share your result"), h("span", { class: "dsum-copied", "aria-hidden": "true" }, icon("check"), "Ready to paste")),
      div(
        "dsum-share-row",
        div("dsum-share-text", marks.length ? h("span", { class: "dsum-marks", role: "img", "aria-label": spoken(marks) }, marks.map((m, i) => h("i", { "data-tier": m, vars: { "--i": String(i) } }))) : null, line ? span("dsum-share-line", line) : null),
        copy
      )
    ),
    out.el
  );
}

// A snap's grade on the -2 to +2 scale, with its ceiling marked.
const onScale = (v) => ((Math.max(-2, Math.min(2, v)) + 2) / 4) * 100;
function meter(c) {
  if (c.value === null) return null;
  const a = onScale(Math.min(0, c.value));
  const b = onScale(Math.max(0, c.value));
  const vars = { "--a": pct(a), "--w": pct(b - a), "--v": pct(onScale(c.value)), "--c": pct(onScale(c.ceiling ?? c.value)) };
  return h("span", { class: "dsum-meter", "aria-hidden": "true", "data-sign": c.value < 0 ? "-" : c.value > 0 ? "+" : "0", vars }, c.left > 0 ? h("em") : null, h("i"), c.ceiling !== null ? h("b") : null);
}

function worth(c) {
  if (c.ceiling === null) return span("dsum-worth", TIER_LABEL[tierOf(c.value)] || c.label);
  if (c.full) return h("span", { class: "dsum-worth", "data-full": "" }, icon("check"), "Full value");
  return h("span", { class: "dsum-worth" }, "of ", h("b", { text: playGrade(c.ceiling) }), h("span", { class: "qm-sr", text: " possible" }));
}

function detailView(c) {
  const d = c.more;
  const a = d.answer;
  const facts = d.facts.map((x) => h("div", { "data-t": TONE[x.tone] || null }, h("dt", { text: x.label }), h("dd", { text: x.value })));
  if (c.ceiling !== null && !(a && a.worth === playGrade(c.ceiling))) facts.unshift(h("div", {}, h("dt", { text: "Ceiling" }), h("dd", { text: playGrade(c.ceiling) })));
  return div(
    "dsum-more-in",
    d.tags.length || c.where ? div("dsum-tags", c.where ? h("span", { class: "dsum-tag", text: c.where }) : null, d.tags.map((t) => h("span", { class: "dsum-tag", "data-t": TONE[t.tone] || null, text: t.text }))) : null,
    d.link ? h("p", { class: "dsum-link", text: d.link }) : null,
    a ? h("p", { class: "dsum-answer" }, span("dsum-label", a.title), a.who ? h("b", { text: [a.who, a.route].filter(Boolean).join(" · ") }) : null, a.at ? span("", `at ${a.at}`) : null, a.worth ? span("dsum-answer-worth", `worth ${a.worth}`) : null, a.hit ? span("dsum-hit", "Your throw") : null) : null,
    facts.length ? h("dl", { class: "dsum-facts" }, facts) : null,
    d.notes.length ? h("ul", { class: "dsum-notes" }, d.notes.map((n) => h("li", { text: n }))) : null,
    d.reads.length ? div("dsum-reads", span("dsum-label", "At release"), d.reads.map((r) => h("span", { class: "dsum-read", "data-thrown": r.thrown ? "" : null, "data-open": r.word, vars: { "--v": pct(Math.max(6, r.fill * 100)) } }, h("b", { text: r.who }), span("dsum-read-route", r.route), h("i"), span("", r.word)))) : null,
    d.key ? h("p", { class: "dsum-keyline" }, span("dsum-label", "Key"), h("span", { text: d.key })) : null
  );
}

const CALLS = { best: ["Best snap", "up"], costly: ["Costliest", "down"] };

// The two snaps that shaped the day, each a way to its row.
function moments(cards, pick) {
  const two = ["best", "costly"].map((k) => cards.find((c) => c.call === k)).filter(Boolean);
  if (!two.length) return null;
  return div(
    "dsum-moments",
    two.map((c) => {
      const kids = [h("span", { class: "dsum-moment-top" }, icon(CALLS[c.call][1]), CALLS[c.call][0], h("b", { text: c.grade })), h("b", { class: "dsum-moment-play", text: c.play }), span("dsum-moment-say", c.call === "costly" && c.left ? `${c.outcome} · ${one(c.left)} short of its ceiling` : c.outcome), two.length === 1 && c.why ? span("dsum-moment-why", c.why) : null];
      return c.more ? press(`moment-${c.call}`, "dsum-moment", () => pick(c.n - 1), { "data-call": c.call, "data-tier": c.tier, sound: null }, ...kids) : h("div", { class: "dsum-moment", "data-call": c.call, "data-tier": c.tier }, ...kids);
    })
  );
}

function snapView(c, i, toggle) {
  const call = CALLS[c.call];
  const id = `dsum-more-${c.n}`;
  const kids = [
    h("span", { class: "dsum-chip" }, h("small", {}, h("span", { class: "qm-sr", text: "Snap " }), String(c.n)), h("b", { text: c.grade })),
    h("span", { class: "dsum-play" }, momentTag(c), h("b", { text: c.play }), call ? h("span", { class: "dsum-call", "data-call": c.call }, icon(call[1]), call[0]) : null, span("dsum-cov", [c.coverage ? `vs ${c.coverage}` : "", c.why ? "" : c.where].filter(Boolean).join(" · "))),
    h("span", { class: "dsum-out" }, h("b", { text: c.outcome }), span("", c.label || TIER_LABEL[c.tier])),
    c.why ? span("dsum-why", c.why) : null,
    c.value === null ? null : h("span", { class: "dsum-scale-row" }, meter(c), worth(c)),
    c.more ? icon("down", "dsum-caret") : null,
  ];
  const more = c.more ? h("div", { class: "dsum-more", id, hidden: true }) : null;
  const row = c.more ? press(`snap-${c.n}`, "dsum-row", () => toggle(i), { "aria-expanded": "false", "aria-controls": id }, ...kids) : h("div", { class: "dsum-row" }, ...kids);
  const el = h("li", { class: "dsum-snap", "data-tier": c.tier, "data-call": c.call || null, vars: { "--i": String(Math.min(i, 8)) } }, row, more);
  return {
    el,
    row: c.more ? row : null,
    set(on) {
      if (!more) return;
      if (on && !more.firstChild) more.append(detailView(c));
      more.hidden = !on;
      row.setAttribute("aria-expanded", String(on));
      el.toggleAttribute("data-open", on);
    },
  };
}

function dateKeyOf(f, game, info) {
  const k = (game && game.options && game.options.dateKey) || (info && info.dateKey);
  return dayAt(k) !== null && f.over === `Daily No. ${dailyNumber(k)}` ? k : null;
}

// The end screen's actions. `next`: { number, go } for a newer day's Daily.
function actionsFor({ again, menu, href, situations }, next) {
  const how = {
    daily: { glyph: "play", sound: "start", go: next && next.go },
    situations: { glyph: "flag", cls: "dsum-onward", go: () => situations(), title: `${situationCount} real finishes to play` },
    again: { glyph: "restart", sound: "start", go: again },
    menu: { sound: "back", go: menu },
  };
  const acts = finalActs({ next: next ? next.number : null, situations: !!situations });
  const buttons = acts.map(({ id, label, lead }) => button({ label, nav: id, ...how[id], ...(lead ? { kind: "primary", hint: "Space" } : {}) }));
  return { buttons: [...buttons, link({ label: "Main game", href, kind: "ghost" })], first: buttons[0], go: how[acts[0].id].go };
}

export function dailyFinalScreen(f, { again, menu, href, share, info = null, situations = null, next = null }) {
  const game = gameOf(f, info);
  const look = dayLook(f);
  const near = closeness(f);
  const cards = snapCards(f, game);
  const day = dateKeyOf(f, game, info);
  const past = day ? safely(() => standing(f, info.prefs, day)) : null;
  const teams = game && info.theme ? safely(() => matchup(info.theme, game.weather)) : null;

  const top = hero(f, look, near, cards, past);
  const out = shareBox();
  const copy = copyButton(share, { fallback: (t) => (out.show(t), reveal(out.el)) });

  let openAt = -1;
  let last = null;
  const toggle = (j) => {
    if (openAt >= 0) rows[openAt].set(false);
    openAt = openAt === j ? -1 : j;
    if (openAt >= 0) {
      rows[openAt].set(true);
      reveal(rows[openAt].el, 8);
    }
    box.sync();
  };
  const rows = cards.map((c, i) => snapView(c, i, toggle));
  const pressable = rows.map((r) => r.row).filter(Boolean);
  const ol = h("ol", { class: "dsum-list", "data-nav-list": "y" }, rows.map((r) => r.el));
  ol.addEventListener("focusin", (ev) => (last = ev.target));
  const box = scroller("dsum-scroll", cards.length ? ol : h("p", { class: "dsum-empty", text: "No snaps were played." }));
  const anyCeiling = cards.some((c) => c.ceiling !== null);
  const board = h(
    "section",
    { class: "dsum-board", "aria-label": "Snap by snap" },
    div(
      "dsum-board-head",
      h("h2", { text: "Snap by snap" }),
      anyCeiling ? h("span", { class: "dsum-key", "aria-hidden": "true" }, h("i"), "Your grade", h("b"), "Ceiling") : null
    ),
    box
  );

  const picks = past ? null : moments(cards, (i) => {
    cue("select");
    if (openAt !== i) toggle(i);
    focusOn(rows[i].row, { scroll: false });
    reveal(rows[i].el, 8);
  });
  const side = scroller("dsum-side", div("dsum-side-in", top.el, div("dsum-stats", stats(f.stats)), pastView(past, f) || picks));
  const lead = div("dsum-lead", side, shareView(f, share, copy, out));
  const main = div("dsum-body", lead, board);

  let acts = actionsFor({ again, menu, href, situations }, next);
  const bar = h("div", { class: "qm-acts", "data-nav-list": "x", "data-many": next ? "" : null }, acts.buttons);
  const foot = h("footer", { class: "qm-final-foot dsum-foot" }, bar, legend([["✥", "Move"], pressable.length ? ["Enter", "Snap details"] : null, ["Esc", "Menu"]]));

  const el = h(
    "section",
    { class: "qm-screen qm-final-daily", "data-tone": f.tone, "data-day": look, "data-replay": f.replay ? "" : null, "aria-label": "Daily result" },
    // (The game's sound knows an end screen by this class.)
    h("i", { class: "fp-final", hidden: true }),
    h(
      "header",
      { class: "qm-final-top dsum-top" },
      mark(),
      h("p", { class: "qm-final-where" }, h("b", { text: f.replay ? "Replay" : "Final" }), h("span", { text: [f.over, f.book].filter(Boolean).join(" · ") })),
      teams && teams.us.code && teams.them.code ? h("div", { class: "dsum-teams", role: "img", "aria-label": `${teams.us.city} ${teams.joiner} ${teams.them.city}` }, teamTag(teams.us), h("i", { text: teams.joiner }), teamTag(teams.them)) : null
    ),
    main,
    foot
  );

  let stop = () => {};
  const scrolls = (e) => e.scrollHeight - e.clientHeight > 1 && /auto|scroll/.test(getComputedStyle(e).overflowY);
  const go = (ev, to) => {
    ev.preventDefault();
    if (to) {
      focusOn(to);
      cue("move");
    }
    return true;
  };
  const entry = () => (last && last.isConnected ? last : pressable[0]);

  return {
    id: "final-daily",
    el,
    guard: 450,
    still: true,
    box,
    first: () => acts.first,
    go: () => acts.go(),
    // The day turned while this screen was up.
    offer(later) {
      const had = bar.contains(document.activeElement);
      acts = actionsFor({ again, menu, href, situations }, later);
      bar.toggleAttribute("data-many", !!later);
      bar.replaceChildren(...acts.buttons);
      if (had) focusOn(acts.first, { scroll: false });
    },
    back: () => (cue("back"), menu()),
    shown(back2) {
      if (back2) el.setAttribute("data-settled", "");
      else if (f.grade !== null) stop = countUp(top.n, f.grade, 650);
    },
    left: () => stop(),
    gone: () => stop(),
    keys(ev, code, focus) {
      if (focus && focus.tagName === "TEXTAREA") {
        if (code === "Tab") return false;
        if (code === "ArrowDown") return go(ev, acts.first);
        return true;
      }
      const up = code === "ArrowUp";
      const down = code === "ArrowDown";
      if (code === "PageUp" || code === "PageDown") return scrollKeys(scrolls(main) ? main : (focus && lead.contains(focus) && [lead, side].find(scrolls)) || box)(ev, code);
      if (!focus) return false;
      const stacked = getComputedStyle(main).display === "flex";
      // With no snap to stop on, the arrows scroll the list.
      const loose = pressable.length ? null : [main, box].find(scrolls) || null;
      const roll = loose && scrollKeys(loose);
      const above = loose && loose.scrollTop > 1;
      const below = loose && loose.scrollHeight - loose.clientHeight - loose.scrollTop > 1;
      if (foot.contains(focus)) {
        if (down) return below ? roll(ev, code) : (ev.preventDefault(), true);
        if (!up) return false;
        if (above) return roll(ev, code);
        return go(ev, stacked ? pressable[pressable.length - 1] || copy : entry() || copy);
      }
      if (focus === copy) {
        if (down) return below ? roll(ev, code) : go(ev, stacked && pressable.length ? pressable[0] : acts.first);
        if (code === "ArrowRight" && !stacked && pressable.length) return go(ev, entry());
        const pick = picks && picks.getClientRects().length ? picks.querySelector("button") : null;
        if (up && pick) return go(ev, pick);
        if (up) {
          if (above) return roll(ev, code);
          const s = [main, lead, side].find(scrolls) || side;
          return scrolls(s) && s.scrollTop > 0 ? scrollKeys(s)(ev, code) : (ev.preventDefault(), true);
        }
        return false;
      }
      if (picks && picks.contains(focus)) {
        if (down) return go(ev, copy);
        if (up) return scrolls(side) && side.scrollTop > 0 ? scrollKeys(side)(ev, code) : (ev.preventDefault(), true);
        const all = [...picks.querySelectorAll("button")];
        const k = all.indexOf(focus);
        if (code === "ArrowRight") return go(ev, all[k + 1] || entry());
        if (code === "ArrowLeft") return go(ev, all[k - 1]);
        return false;
      }
      const i = pressable.indexOf(focus);
      if (i < 0) return false;
      if (down && i === pressable.length - 1) return go(ev, acts.first);
      if (up && i === 0) return stacked ? go(ev, copy) : (ev.preventDefault(), true);
      if (code === "ArrowLeft" && !stacked) return go(ev, copy);
      if (code === "ArrowRight" && !stacked) return (ev.preventDefault(), true);
      return false;
    },
  };
}
