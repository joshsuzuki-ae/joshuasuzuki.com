// The start menu: today's Daily over a window onto the stadium, with the
// rest of the game in a rail beside it.
import { h, svg, icon, button, wearVars, mark, over, chip, pips, level, fieldStrip, legend, teamTag } from "./kit.js";
import { plural, history, snapRow, statLine, toneOf, bookCard, gentle } from "./model.js";
import { spoken, press, soundButton, mainLink, playArt, copyButton, shareBox } from "./parts.js";
import { backdropWindow } from "./backdrop-view.js";
import { DIRS, move, focusOn } from "./nav.js";
import { cue } from "./bridge.js";
import { savedDailyFor } from "../resume.js";
import { gameGrade, todayKey } from "../../../js/sim/game.js";
import { bandOf, TIER_LABEL } from "../../../js/sim/grading.js";

const SKY = { wind: "wind", rain: "rain", snow: "snow" };
const TIER_SHORT = { dime: "Dime", plus: "Plus", even: "Expected", minus: "Minus", danger: "Danger", none: "No grade" };
const finite = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const mean = (list) => list.reduce((a, b) => a + b, 0) / list.length;

// ------------------------------------------------------------ facts

// The saved game behind Resume: its running grade, line and snaps so far.
export function runFacts(prefs, dateKey, book) {
  const saved = savedDailyFor(prefs, dateKey, book);
  if (!saved) return null;
  const snaps = saved.snaps.map((x) => {
    const s = x || {};
    const res = s.result || {};
    return { ...s, result: { ...res, kind: typeof res.kind === "string" ? res.kind : "" }, grade: { ...(s.grade || {}), play: finite(s.grade && s.grade.play) } };
  });
  const g = finite(gameGrade({ snaps }));
  return {
    grade: g,
    text: g === null ? "–" : g.toFixed(1),
    band: g === null ? "Not graded" : bandOf(g),
    tone: toneOf(g),
    stats: statLine(saved.stats || {}),
    snaps: snaps.map(snapRow),
  };
}

// What the kept share text says beyond the grade: the day's ceiling and the playbook.
export function keptFacts(share) {
  const text = typeof share === "string" ? share : "";
  const of = /Grade [\d.]+ of ([\d.]+) possible/.exec(text);
  const book = /^[^\n]*? No\. -?\d+ · ([^\n]+)/.exec(text);
  return { best: of ? finite(parseFloat(of[1])) : null, perfect: /Grade [\d.]+, the best possible/.test(text), book: book ? book[1].trim() : "" };
}

// How long until the next Daily, at local midnight. Null when `dateKey` isn't today.
export function untilNext(dateKey, now = new Date()) {
  if (dateKey !== todayKey(now)) return null;
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  const mins = Math.max(1, Math.ceil((next - now) / 60000));
  const hrs = Math.floor(mins / 60);
  return hrs ? `${hrs}h ${String(mins % 60).padStart(2, "0")}m` : `${mins}m`;
}

// Streak, average and form over every finished day.
export function recordFacts(prefs, dateKey) {
  const all = history(prefs || {}, dateKey, Infinity);
  const days = all.recent.map((d) => ({ ...d, grade: finite(parseFloat(d.text)) }));
  const today = history({ daily: { [dateKey]: { done: true } } }, dateKey, 1).recent[0];
  let streak = 0;
  if (today && days.length && today.number - days[0].number <= 1) {
    streak = 1;
    while (streak < days.length && days[streak].number === days[streak - 1].number - 1) streak++;
  }
  const graded = days.map((d) => d.grade).filter((g) => g !== null);
  const average = graded.length ? mean(graded) : null;
  const trend = graded.length > 1 && days[0].grade !== null ? graded[0] - mean(graded.slice(1, 6)) : null;
  return { played: all.played, best: all.best, streak, average, trend, days };
}

// Today's grade against the days before it.
export function standing(rec, dateKey, grade) {
  if (grade === null) return "";
  const before = rec.days.filter((d) => d.key !== dateKey && d.grade !== null).map((d) => d.grade);
  if (!before.length) return "";
  if (grade > Math.max(...before)) return "Your best yet";
  const d = grade - mean(before);
  if (Math.abs(d) < 0.05) return "Level with your average";
  return `${Math.abs(d).toFixed(1)} ${d > 0 ? "above" : "below"} your average`;
}

// The situations this browser has cleared. Anything unreadable counts as none.
export function clearedSet(cards, raw) {
  const out = new Set();
  let rec = null;
  try {
    rec = JSON.parse(raw || "null");
  } catch {
    return out;
  }
  if (!rec || typeof rec !== "object" || Array.isArray(rec)) return out;
  for (const c of cards) {
    const r = Object.prototype.hasOwnProperty.call(rec, c.id) ? rec[c.id] : null;
    if (r && typeof r === "object" && finite(r.cleared) > 0) out.add(c.id);
  }
  return out;
}

const seconds = (clock) => String(clock || "").split(":").reduce((a, b) => a * 60 + (Number(b) || 0), 0);

// A short, gentler second finish for a new player, of another kind than the featured one.
export function warmup(cards, featured, number = 0, cleared = new Set()) {
  const rest = (cards || []).filter((c) => c.id !== featured.id);
  if (!rest.length) return null;
  const prefer = (list, ok) => (list.some(ok) ? list.filter(ok) : list);
  const from = prefer(prefer(prefer(prefer(rest, gentle), (c) => !cleared.has(c.id)), (c) => seconds(c.clock) <= 180), (c) => c.group !== featured.group);
  const easiest = Math.min(...from.map((c) => c.difficulty));
  const pick = from.filter((c) => c.difficulty === easiest);
  return pick[(((number || 0) % pick.length) + pick.length) % pick.length];
}

// The line under the title of a Daily not yet begun.
export function kickoffLine(m) {
  const rest = "Five snaps, the same for everyone on your playbook, graded on every throw.";
  if (!m || !m.us.city || !m.them.city) return rest;
  const where = m.road ? `Take ${m.us.city} on the road to ${m.them.city}` : `Lead ${m.us.city} at home against ${m.them.city}`;
  const sky = { rain: " in the rain", snow: " in the snow", wind: " in the wind" }[m.weather] || (m.time === "night" ? " under the lights" : "");
  return `${where}${sky}. ${rest}`;
}

// ------------------------------------------------------------ pieces

const flame = () => svg("svg", { class: "qm-icon", viewBox: "0 0 24 24", "aria-hidden": "true" }, svg("path", { d: "M12 3c1 4 6 6 6 11.5a6 6 0 01-12 0c0-2.5 1.2-4 2.5-5.5.3 2 1 3 2 3.5C10 9 10.5 6 12 3z" }));
const head = (glyph, text, note = null) => h("span", { class: "st-head" }, h("span", { class: "st-label" }, icon(glyph), h("span", { text })), note ? h("span", { class: "st-note", text: note }) : null);
const go = (text) => h("span", { class: "st-go" }, h("span", { text }), icon("next"));
const fact = (label, value, cls = "") => h("div", { class: cls || null }, h("dt", { text: label }), h("dd", { text: value }));

function banner(m) {
  const side = (t, who) => h("span", { class: "st-side", "data-side": who, vars: wearVars(t) }, h("b", { text: t.code }), h("span", { class: "st-city", "data-long": (t.city || "").length > 11 ? "" : null }, h("span", { text: t.city }), h("small", { text: who === "us" ? "You" : m.road ? "Home" : "Away" })));
  return h("div", { class: "st-banner", role: "img", "aria-label": `${m.us.city} ${m.joiner === "at" ? "at" : "versus"} ${m.them.city}` }, side(m.us, "us"), h("i", { text: m.joiner }), side(m.them, "them"));
}

// Five snaps across the hero, each with what it earned.
function track(marks, snaps = null) {
  return h(
    "ol",
    { class: "st-track", "aria-label": spoken(marks) },
    marks.map((t, i) => {
      const s = snaps && snaps[i];
      const ahead = t === "next" || t === "open";
      const top = ahead ? (t === "next" ? "Up next" : `Snap ${i + 1}`) : s ? s.grade : TIER_SHORT[t] || "";
      const low = s ? s.outcome.replace("Touchdown", "TD").replace("Delay of game", "Delay") : "";
      return h("li", { "data-tier": t, "aria-hidden": "true", title: TIER_LABEL[t] || null, vars: { "--i": String(i) } }, h("b", { text: top }), low ? h("span", { text: low }) : null);
    })
  );
}

function hero(ctx, rec) {
  const { state: st, match: m, lead } = ctx;
  const { status, progress: p, result: r } = st;
  const info = ctx.info || {};
  const start = (label, fn) => button({ label, kind: "primary", cls: "tv-lead qm-btn-lg st-play", nav: "start", "data-start": "", glyph: "play", sound: "start", hint: "Enter", go: fn });
  const again = (more = "") => button({ label: "Start over", cls: "qm-btn-lg st-alt", nav: "restart", glyph: "restart", "aria-label": more ? `Start over with ${more}` : null, go: ctx.startOver }, more ? h("span", { class: "st-with", text: `with ${more}` }) : null);
  const out = shareBox();
  let tag = null;
  let headline;
  let say = null;
  let side = null;
  let strip = null;
  let acts;
  let tick = null;

  if (status === "resume" || status === "other") {
    const run = runFacts(info.prefs, info.dateKey, p.book);
    const left = p.total - p.played;
    tag = chip("In progress", "hot");
    headline = h("h1", { class: "st-title", "aria-label": `Snap ${p.snap} of ${p.total}` }, "Snap ", h("em", { text: String(p.snap) }), h("span", { text: ` of ${p.total}` }));
    if (status === "other") {
      const saved = bookCard(p.book);
      say = h("p", { class: "st-say st-saved" }, teamTag(saved.look), h("span", {}, "Saved on ", h("b", { text: p.bookName }), ". Resume switches back to it."));
      acts = [start("Resume", ctx.resumeOther), again(ctx.book.short)];
    } else {
      say = h("p", { class: "st-say", text: `${plural(left, "snap")} to go. Your progress is saved for today.` });
      acts = [start("Resume", ctx.play), again()];
    }
    if (run) {
      side = h(
        "div",
        { class: "st-panel st-run", "data-tone": run.tone },
        h("p", { class: "st-run-grade" }, h("small", { text: "Running grade" }), h("b", { text: run.text }), h("span", { text: run.band })),
        h("dl", { class: "st-facts" }, run.stats.slice(0, 4).map((s) => fact(s.label, s.value)))
      );
    }
    strip = track(p.marks, run && run.snaps);
  } else if (status === "done") {
    const kept = keptFacts(r.share);
    const place = standing(rec, info.dateKey, r.grade);
    tag = chip("Final", "good");
    headline = h(
      "div",
      { class: "st-result", "data-tone": r.tone, "data-ungraded": r.grade === null ? "" : null },
      h("p", { class: "qm-hero-score st-score" }, h("b", { text: r.grade === null ? r.band : r.text }), r.grade === null ? null : h("span", { text: r.band })),
      h("h1", { class: "st-score-label", text: "Today's grade" }),
      place ? h("p", { class: "st-place", text: place }) : null
    );
    const when = h("b");
    const whenLabel = h("span");
    const live = !!untilNext(info.dateKey);
    // A date held by the address has no next Daily to wait for.
    if (!ctx.pinned) {
      tick = () => {
        const t = untilNext(info.dateKey);
        const due = live && !t;
        whenLabel.textContent = t ? `Daily No. ${st.number + 1} in` : `Daily No. ${st.number + 1}`;
        when.textContent = t || (due ? "Ready" : "Tomorrow");
        if (!t && ctx.turned) queueMicrotask(ctx.turned);
      };
      tick();
    }
    const facts = [r.rating === null ? null : fact("Passer rating", r.rating.toFixed(1)), kept.perfect ? fact("Best possible", r.text) : kept.best === null ? null : fact("Best possible", kept.best.toFixed(1))].filter(Boolean);
    const clock = tick ? h("p", { class: "st-clock" }, icon("clock"), h("span", { class: "st-clock-words" }, whenLabel, when)) : null;
    side = clock || facts.length ? h("div", { class: "st-panel st-next" }, clock, facts.length ? h("dl", { class: "st-facts" }, facts) : null) : null;
    say = h("p", { class: "st-say", text: `${kept.book ? `Played on ${kept.book}. ` : ""}Your first finish counts; replays are for practice.` });
    strip = st.marks.some((t) => t !== "open") ? track(st.marks) : null;
    acts = [start("Play again", ctx.play), copyButton(ctx.share, { cls: "qm-btn-lg st-alt", fallback: out.show })];
  } else {
    headline = h("h1", { class: "st-title", text: lead.title });
    say = h("p", { class: "st-say", text: kickoffLine(m) });
    strip = h("div", { class: "st-open" }, pips(st.marks, spoken(st.marks)), h("span", { text: rec.streak ? `Keep your ${rec.streak}-day streak alive` : "Your first finish counts" }));
    acts = [start("Play now", ctx.play)];
  }

  const sky = m ? h("p", { class: "st-sky" }, icon(m.time === "day" ? "sun" : "moon"), h("span", { text: m.kickoff }), SKY[m.weather] ? icon(SKY[m.weather]) : h("i", { text: "·" }), h("span", { text: m.sky })) : null;
  const win = backdropWindow(ctx.book);
  const top = h("div", { class: "qm-hero-top st-top" }, m ? banner(m) : null, sky);
  const copy = h(
    "div",
    { class: "qm-hero-copy st-copy" },
    h("div", { class: "st-words" }, h("div", { class: "qm-kicker st-kicker" }, over(lead.over, "qm-over-hot"), tag), headline, say, out.el),
    side,
    strip,
    h("div", { class: "qm-acts st-acts", "data-nav-list": "x" }, acts)
  );
  const el = h("section", { class: "qm-hero st-hero", "data-status": status, "aria-label": lead.over }, win, top, copy);
  return { el, win, between: [top, copy], lead: acts[0], tick };
}

const scoreRow = (t, n, us) => h("span", { class: "st-row", vars: wearVars(t) }, h("b", { class: "st-code", text: t.code }), h("span", { class: "st-row-city" }, h("span", { text: t.city }), us ? h("small", { text: "You" }) : null), h("span", { class: "qm-timeouts", "aria-hidden": "true" }, [0, 1, 2].map((i) => h("i", { class: i < n ? "on" : "" }))), h("b", { class: "st-pts", text: String(t.points) }));

function situationsTile(ctx, cleared) {
  const f = ctx.featured;
  const count = cleared.size ? `${cleared.size} of ${ctx.count} cleared` : `${ctx.count} real finishes`;
  const top = head("flag", "Situations", count);
  // (Phones have room for the short form only.)
  if (cleared.size) top.dataset.short = `${cleared.size}/${ctx.count} cleared`;
  const browse = press(
    "situations",
    "st-browse",
    () => ctx.open("situations"),
    { "aria-label": `Situations, ${count}. Featured: ${f.name}, ${f.us.city} ${f.us.points}, ${f.them.city} ${f.them.points}, ${f.clock} left in the ${f.period}. ${f.need}.` },
    top,
    h("span", { class: "st-feat" }, h("span", { class: "st-event", text: `${cleared.has(f.id) ? "Cleared" : "Featured"} · ${f.event}` }), h("b", { class: "st-name", "data-long": f.name.length > 20 ? "" : null, text: f.name })),
    h("span", { class: "st-stake" }, h("b", { text: f.clock, "data-long": String(f.clock).length > 4 ? "" : null }), h("span", {}, h("strong", { text: f.need }), h("span", { text: f.period }))),
    h("span", { class: "st-rows" }, scoreRow(f.us, f.ours, true), scoreRow(f.them, f.theirs, false)),
    h("span", { class: "st-spot" }, fieldStrip(f.los, f.us, f.them), h("span", {}, h("span", { text: `${f.down} · ${f.ball}` }), level(f.difficulty, f.level))),
    go(`All ${ctx.count}`)
  );
  const play = ctx.playSituation ? button({ label: "Play", nav: "featured", cls: "st-quick", glyph: "play", sound: "start", "aria-label": `Play ${f.name} now`, go: () => ctx.playSituation(f.id) }) : null;
  return h("section", { class: "qm-tile st-card st-sits", "aria-label": "Situations", vars: wearVars(f.us) }, browse, play);
}

function playbookTile(ctx) {
  const b = ctx.book;
  return press(
    "playbook",
    "qm-tile st-card st-book",
    () => ctx.open("playbook"),
    { vars: wearVars(b.look), "aria-label": `Playbook: ${b.name}. Change playbook` },
    h("span", { class: "st-art", "aria-hidden": "true" }, playArt(b.id, 0, b.pool)),
    h("span", { class: "st-book-words" }, head("book", "Playbook"), h("b", { class: "st-name", text: b.name }), h("span", { class: "st-sub", text: `${b.style} · ${plural(b.plays.length, "play")}` })),
    h("span", { class: "st-go" }, icon("next"))
  );
}

function inviteTile(ctx, cleared) {
  if (ctx.guide && ctx.state.status === "new") {
    const replay = ctx.guide.status ? ctx.guide.status !== "new" : /replay|restart/i.test(ctx.guide.label || "");
    return press(
      "guide",
      "qm-tile st-card st-invite",
      ctx.guide.go,
      { sound: "start", "data-kind": "guide" },
      h("span", { class: "st-badge", "aria-hidden": "true" }, icon("play")),
      h("span", { class: "st-invite-words" }, head("help", replay ? "Tutorial" : "New here?"), h("b", { class: "st-name", text: ctx.guide.label || "How to play" }), h("span", { class: "st-sub", text: "Learn to look, throw and move as you play." })),
      h("span", { class: "st-go", "aria-hidden": "true" }, icon("next"))
    );
  }
  const c = ctx.playSituation ? warmup(ctx.situations, ctx.featured, ctx.state.number, cleared) : null;
  if (!c) return h("section", { class: "qm-tile st-card st-rec" }, head("trophy", "Your record"), h("p", { class: "st-sub", text: "Finish a Daily and your grades and streak show up here." }));
  return press(
    "warmup",
    "qm-tile st-card st-invite",
    () => ctx.playSituation(c.id),
    { sound: "start", "data-kind": "warmup", vars: wearVars(c.us), "aria-label": `Warm-up: play ${c.name}. ${c.need}, ${c.clock} left.` },
    h("span", { class: "st-duel", "aria-hidden": "true" }, [c.us, c.them].map((t) => h("span", { vars: wearVars(t) }, h("span", { text: t.code }), h("b", { text: String(t.points) })))),
    h("span", { class: "st-invite-words" }, head("flag", `Warm-up · ${c.level}`), h("b", { class: "st-name", text: c.name }), h("span", { class: "st-sub", text: `${c.need} · ${c.clock} left` })),
    h("span", { class: "st-go" }, icon("play"))
  );
}

function recordTile(ctx, rec, cleared) {
  if (!rec.played) return inviteTile(ctx, cleared);
  const days = rec.days.slice(0, 7).reverse();
  const bars = days.map((d) => h("li", { "data-tone": d.tone, title: `${d.date}: ${d.text}`, vars: { "--v": `${d.grade === null ? 6 : Math.max(8, Math.min(100, d.grade))}%` } }, h("i"), h("span", { class: "qm-sr", text: `${d.date}: ${d.text}` })));
  const t = rec.trend;
  const trend = t === null || Math.abs(t) < 0.05 ? null : h("span", { class: "st-trend", "data-tone": t > 0 ? "good" : "bad", title: "Latest grade against the five before it" }, icon(t > 0 ? "arrowUp" : "arrowDown"), h("span", { text: `${Math.abs(t).toFixed(1)}` }), h("small", { text: "vs recent" }));
  return h(
    "section",
    { class: "qm-tile st-card st-rec", "aria-label": "Your Daily record" },
    h("div", { class: "st-head" }, h("span", { class: "st-label" }, icon("trophy"), h("span", { text: "Your record" })), trend || h("span", { class: "st-note", text: `${plural(rec.played, "day")} played` })),
    h(
      "div",
      { class: "st-rec-body" },
      h(
        "dl",
        { class: "st-rec-facts" },
        h("div", { class: "st-streak", "data-on": rec.streak ? "" : null }, h("dt", { text: "Day streak" }), h("dd", {}, rec.streak ? flame() : null, String(rec.streak))),
        fact("Best", rec.best || "–"),
        fact("Average", rec.average === null ? "–" : rec.average.toFixed(1))
      ),
      rec.best === null ? null : h("ol", { class: "st-bars", "aria-label": "Recent grades" }, bars)
    )
  );
}

// Arrow keys between the hero and the rail beside it, and around the
// featured game's Play button, which sits on a corner of the card that opens
// the picker where plain geometry can miss it.
function cardKeys(el) {
  const card = el.querySelector(".st-sits");
  const [browse, quick] = card.children;
  const acts = el.querySelector(".st-acts");
  const step = (ev, to) => {
    ev.preventDefault();
    if (to && to !== document.activeElement) {
      focusOn(to);
      cue("move");
    }
    return true;
  };
  return (ev, code, focus) => {
    const dir = DIRS[code];
    if (!dir || !focus) return false;
    const beside = card.getBoundingClientRect().left >= acts.getBoundingClientRect().right - 1;
    if (beside && dir === "right" && focus === acts.lastElementChild) return step(ev, browse);
    if (beside && dir === "left" && (focus === browse || focus === quick)) return step(ev, acts.lastElementChild);
    if (!quick) return false;
    if (focus === browse && dir === "down") return step(ev, quick);
    if (focus === quick) {
      if (dir === "up") return step(ev, browse);
      // Look past the card it sits on.
      browse.setAttribute("data-skip", "");
      const to = move(el, dir, quick);
      browse.removeAttribute("data-skip");
      return step(ev, to);
    }
    if (focus !== browse && dir === "up" && move(el, dir, focus) === browse) return step(ev, quick);
    return false;
  };
}

function readCleared(cards) {
  try {
    return clearedSet(cards || [], localStorage.getItem("qb-fp:menus-cleared:v1"));
  } catch {
    return new Set();
  }
}

export function homeScreen(ctx) {
  const info = ctx.info || {};
  const rec = recordFacts(info.prefs, info.dateKey);
  const cleared = readCleared(ctx.situations);
  const main = hero(ctx, rec);
  const sound = soundButton(ctx.sound);
  const util = (nav, glyph, label) => press(nav, "qm-util st-util", () => ctx.open(nav), {}, icon(glyph), h("span", { text: label }));
  let timer = 0;
  const stop = () => {
    clearInterval(timer);
    timer = 0;
  };
  const el = h(
    "section",
    { class: "qm-screen qm-home", "aria-label": "Main menu", "data-scroll": "" },
    h("header", { class: "qm-top st-bar" }, mark(), h("p", { class: "qm-top-date", text: ctx.state.date }), h("div", { class: "qm-top-side" }, sound.el, mainLink(ctx))),
    h("div", { class: "qm-grid st-grid" }, main.el, situationsTile(ctx, cleared), playbookTile(ctx), recordTile(ctx, rec, cleared)),
    h(
      "footer",
      { class: "qm-foot st-foot" },
      h("nav", { class: "qm-utils st-utils", "aria-label": "More", "data-nav-list": "x" }, util("settings", "sliders", "Settings"), util("controls", "pad", "Controls"), util("credits", "info", "Credits")),
      legend([["✥", "Move"], ["Enter", "Select"], ["?", "Controls"]])
    )
  );
  return {
    id: "home",
    el,
    still: true,
    first: () => main.lead,
    go: () => main.lead.click(),
    shown(back) {
      sound.sync();
      stop();
      if (back && ctx.turned) queueMicrotask(ctx.turned);
      if (main.tick) {
        main.tick();
        timer = setInterval(main.tick, 20000);
      }
    },
    left: stop,
    keys: cardKeys(el),
    gone() {
      stop();
      sound.off();
    },
    window: main.win,
    between: main.between,
  };
}
