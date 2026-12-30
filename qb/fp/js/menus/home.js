// The start menu, a board of tiles around a window onto the stadium, and the
// pause menu, one panel over the stopped game.
import { h, icon, key, button, link, wearVars, mark, over, chip, pips, teamTag, stats, level, fieldStrip, legend, scroller } from "./kit.js";
import { cue } from "./bridge.js";
import { situationGroups, plural } from "./model.js";
import { scoreboard, playArt, meters } from "./pickers.js";
import { snapList, copyButton, shareBox } from "./finals.js";

const SKY = { wind: "wind", rain: "rain", snow: "snow" };
const TIER_WORDS = { dime: "dime", plus: "plus play", even: "even play", minus: "minus play", danger: "danger play", none: "not graded", next: "next", open: "to come" };
const spoken = (marks) => marks.map((m, i) => `Snap ${i + 1}: ${TIER_WORDS[m] || m}`).join(", ");

// A button whose face is a whole tile or row.
const press = (nav, cls, go, props, ...kids) => button({ nav, go, cls: `qm-bare ${cls}`, ...props }, ...kids);
const head = (glyph, text, note = null) => h("span", { class: "qm-tile-head" }, h("span", { class: "qm-tile-label" }, icon(glyph), h("span", { text })), note);
const more = (text) => h("span", { class: "qm-tile-go" }, h("span", { text }), icon("next"));

function soundButton(sound) {
  const b = button({ kind: "ghost", nav: "sound", cls: "qm-sound", sound: null, go: () => {
    const on = sound.toggle();
    cue(on ? "toggleOn" : "toggleOff");
    sync();
  } });
  const sync = () => {
    const on = !!sound.on();
    const words = on ? "Sound on" : "Sound off";
    b.setAttribute("aria-pressed", String(on));
    b.setAttribute("aria-label", words);
    b.replaceChildren(icon(on ? "sound" : "mute"), h("span", { class: "qm-btn-label", text: words }));
  };
  sync();
  return { el: b, sync, off: sound.watch(sync) };
}

const mainLink = (ctx) => link({ label: "Main game", href: ctx.href, kind: "ghost", cls: "qm-main-link", before: ctx.toMain });

// The two sides, each on its own color.
function matchupSlabs(m) {
  const side = (t, who) => h("span", { class: "qm-slab", "data-side": who, vars: wearVars(t) }, h("b", { text: t.code }), h("span", { text: t.city }));
  return h("div", { class: "qm-slabs", role: "img", "aria-label": `${m.us.city} ${m.joiner === "at" ? "at" : "versus"} ${m.them.city}` }, side(m.us, "us"), h("i", { text: m.joiner }), side(m.them, "them"));
}

// ------------------------------------------------------------ start

function hero(ctx) {
  const { state: st, match: m, lead } = ctx;
  const { status, progress: p, result: r } = st;
  const start = (label, go) => button({ label, kind: "primary", cls: "tv-lead qm-btn-lg", nav: "start", "data-start": "", glyph: "play", sound: "start", hint: "Enter", go });
  let title;
  let say;
  let acts;
  let marks = st.marks;
  let score = null;
  const out = shareBox();
  if (status === "resume") {
    title = `Snap ${p.snap} of ${p.total}`;
    say = "Your game is saved where you left it.";
    acts = [start("Resume", ctx.play), button({ label: "Start over", cls: "qm-btn-lg", nav: "restart", glyph: "restart", go: ctx.startOver })];
  } else if (status === "other") {
    title = `Snap ${p.snap} of ${p.total}`;
    say = `Your saved game uses the ${p.bookName} playbook.`;
    marks = p.marks;
    acts = [start("Resume", ctx.resumeOther), button({ label: `Start over with ${ctx.book.short}`, cls: "qm-btn-lg", nav: "restart", glyph: "restart", go: ctx.startOver })];
  } else if (status === "done") {
    title = "Today's grade";
    say = r.rating === null ? "A new five comes tomorrow." : `${r.rating.toFixed(1)} passer rating. A new five comes tomorrow.`;
    score = h("p", { class: "qm-hero-score", "data-tone": r.tone }, h("b", { text: r.text }), h("span", { text: r.band }));
    acts = [start("Play again", ctx.play), copyButton(ctx.share, { cls: "qm-btn-lg", fallback: out.show })];
  } else {
    title = lead.title;
    say = "Five snaps, the same for everyone on your playbook today. Read the defense and get graded on every throw.";
    acts = [start("Play now", ctx.play)];
  }
  const sky = m ? h("p", { class: "qm-sky-note" }, icon(m.time === "day" ? "sun" : "moon"), h("span", { text: m.kickoff }), SKY[m.weather] ? icon(SKY[m.weather]) : null, h("span", { text: m.sky })) : null;
  const win = h("div", { class: "qm-window", "aria-hidden": "true" }, h("div", { class: "qm-standin" }, playArt(ctx.book.id, 0)), h("i", { class: "qm-window-shade" }), h("i", { class: "qm-corners" }));
  const top = h("div", { class: "qm-hero-top" }, m ? matchupSlabs(m) : null, sky);
  const copy = h(
    "div",
    { class: "qm-hero-copy" },
    h(
      "div",
      { class: "qm-hero-words" },
      h("div", { class: "qm-kicker" }, over(lead.over, "qm-over-hot"), status === "resume" || status === "other" ? chip("In progress", "hot") : status === "done" ? chip("Complete", "good") : null),
      h("h1", { class: "qm-hero-title", text: title }),
      score,
      h("p", { class: "qm-hero-say", text: say }),
      out.el
    ),
    h("div", { class: "qm-hero-foot" }, pips(marks, spoken(marks)), h("div", { class: "qm-acts", "data-nav-list": "x" }, acts))
  );
  const el = h("section", { class: "qm-hero", "data-status": status, "aria-label": lead.over }, win, top, copy);
  return { el, win, between: [top, copy], lead: acts[0] };
}

function situationsTile(ctx) {
  const f = ctx.featured;
  const row = (t, n) => h("span", { class: "qm-mini", vars: wearVars(t) }, h("b", { class: "qm-mini-code", text: t.code }), h("span", { class: "qm-mini-city", text: t.city }), h("span", { class: "qm-timeouts", "aria-hidden": "true" }, [0, 1, 2].map((i) => h("i", { class: i < n ? "on" : "" }))), h("b", { class: "qm-mini-pts", text: String(t.points) }));
  return press(
    "situations",
    "qm-tile qm-sits",
    () => ctx.open("situations"),
    { vars: wearVars(f.us), "aria-label": `Situations, ${ctx.count} real finishes` },
    head("flag", "Situations", h("span", { class: "qm-tile-note", text: `${ctx.count} real finishes` })),
    h("span", { class: "qm-sits-body" }, h("b", { class: "qm-tile-title", text: "Rewrite the finish" }), h("span", { class: "qm-tile-say", text: "Take over a famous game in its last minutes." })),
    h(
      "span",
      { class: "qm-feature" },
      h("span", { class: "qm-over", text: `Featured · ${f.event}` }),
      h("span", { class: "qm-feature-clock" }, h("b", { text: f.clock }), h("span", {}, h("strong", { text: f.period }), h("span", { text: f.need }))),
      h("b", { class: "qm-feature-name", text: f.name }),
      h("span", { class: "qm-minis" }, row(f.us, f.ours), row(f.them, f.theirs)),
      h("span", { class: "qm-feature-spot" }, fieldStrip(f.los, f.us, f.them), h("span", {}, h("span", { text: `${f.down} · ${f.ball}` }), level(f.difficulty, f.level)))
    ),
    h("span", { class: "qm-sits-kinds" }, situationGroups.map((g) => h("span", {}, h("b", { text: String(g.count) }), h("span", { text: g.name })))),
    more("Choose a situation")
  );
}

function playbookTile(ctx) {
  const b = ctx.book;
  return press(
    "playbook",
    "qm-tile qm-pb",
    () => ctx.open("playbook"),
    { vars: wearVars(b.look), "aria-label": `Playbook: ${b.name}. Change playbook` },
    h("span", { class: "qm-pb-words" }, head("book", "Playbook"), h("b", { class: "qm-tile-title", text: b.name }), h("span", { class: "qm-pb-style", text: `${b.style} · ${plural(b.plays.length, "play")}` }), h("span", { class: "qm-tile-say", text: b.say }), more("Change playbook")),
    h("span", { class: "qm-pb-art", "aria-hidden": "true" }, playArt(b.id, 0), h("small", { text: b.plays[0].name })),
    h("span", { class: "qm-pb-meters", "aria-hidden": "true" }, meters(b.tendencies))
  );
}

function recordTile(past, st) {
  if (!past.played) {
    return h(
      "section",
      { class: "qm-tile qm-past", "data-empty": "", "aria-label": "Your Daily record" },
      head("trophy", "Your record"),
      h("div", { class: "qm-bars", "aria-hidden": "true" }, [40, 62, 52, 78, 90].map((v) => h("span", { vars: { "--v": `${v}%` } }, h("i")))),
      h("p", { class: "qm-tile-say", text: "Finish a Daily and your best grade shows up here." })
    );
  }
  const bars = past.recent.slice().reverse().map((d) => {
    const v = parseFloat(d.text);
    return h("li", { "data-tone": d.tone, vars: { "--v": `${Number.isFinite(v) ? Math.max(6, Math.min(100, v)) : 6}%` } }, h("b", { text: d.text }), h("span", { class: "qm-bar", "aria-hidden": "true" }, h("i")), h("small", { text: d.number === st.number ? "Today" : d.date }));
  });
  return h(
    "section",
    { class: "qm-tile qm-past", "aria-label": "Your Daily record" },
    head("trophy", "Your record", h("span", { class: "qm-tile-note", text: `${plural(past.played, "day")} played` })),
    h("div", { class: "qm-past-body" }, h("p", { class: "qm-best" }, h("b", { text: past.best || "–" }), h("span", { text: "Best grade" })), h("ol", { class: "qm-bars" }, bars))
  );
}

export function homeScreen(ctx) {
  const main = hero(ctx);
  const sound = soundButton(ctx.sound);
  const util = (nav, glyph, label) => press(nav, "qm-util", () => ctx.open(nav), {}, icon(glyph), h("span", { text: label }), icon("next", "qm-util-go"));
  const el = h(
    "section",
    { class: "qm-screen qm-home", "aria-label": "Main menu", "data-scroll": "" },
    h("header", { class: "qm-top" }, mark(), h("p", { class: "qm-top-date", text: ctx.state.date }), h("div", { class: "qm-top-side" }, sound.el, mainLink(ctx))),
    h(
      "div",
      { class: "qm-grid" },
      main.el,
      situationsTile(ctx),
      playbookTile(ctx),
      h("nav", { class: "qm-utils", "aria-label": "More" }, util("settings", "sliders", "Settings"), util("controls", "pad", "Controls"), util("credits", "info", "Credits")),
      recordTile(ctx.past, ctx.state)
    ),
    h("footer", { class: "qm-foot" }, h("p", { class: "qm-foot-note", text: "A new Daily every day. Your first finish counts." }), legend([["✥", "Move"], ["Enter", "Select"], ["?", "Controls"]]))
  );
  return { id: "home", el, still: true, first: () => main.lead, go: () => main.lead.click(), shown: sound.sync, gone: sound.off, window: main.win, between: main.between };
}

// ------------------------------------------------------------ pause

const facts = (rows) => h("dl", { class: "qm-facts" }, rows.filter((r) => r[1]).map(([k, v]) => h("div", {}, h("dt", { text: k }), h("dd", { text: v }))));

function dailyNow(g) {
  return [
    h(
      "div",
      { class: "qm-now-head" },
      h("div", {}, over(g.over, "qm-over-hot"), h("h2", { class: "qm-title", text: g.done ? "All five played" : `Snap ${g.snap} of ${g.total}` }), g.down ? h("p", { class: "qm-now-say", text: `${g.down} · ${g.ball}` }) : null),
      g.grade === null ? null : h("p", { class: "qm-best", "data-tone": g.tone }, h("b", { text: g.grade }), h("span", { text: g.done ? g.band : `${g.band} so far` }))
    ),
    pips(g.marks, spoken(g.marks)),
    g.played ? stats(g.stats) : g.match ? matchupSlabs(g.match) : null,
    g.played ? h("div", { class: "qm-now-list" }, h("h3", { class: "qm-section", text: "Snap by snap" }), snapList(g.snaps)) : h("p", { class: "qm-empty", text: "Each snap's result and grade shows up here once you've played it." }),
  ];
}

function situationNow(g) {
  return [
    h("div", { class: "qm-now-head" }, h("div", {}, over(g.over, "qm-over-hot"), h("h2", { class: g.title.length > 20 ? "qm-title qm-title-long" : "qm-title", text: g.title }))),
    scoreboard(g.us, g.them, { ours: g.ours, theirs: g.theirs, mid: [h("b", { text: g.clock }), h("small", { text: g.period })] }),
    g.need ? h("div", { class: "qm-need" }, h("span", { text: "You need" }), h("b", { text: g.need })) : null,
    g.los === null ? null : h("div", { class: "qm-spot" }, h("div", { class: "qm-spot-words" }, h("b", { text: g.down }), h("span", { text: g.ball })), fieldStrip(g.los, g.us, g.them)),
    g.played ? stats(g.stats) : null,
    g.played ? h("div", { class: "qm-now-list" }, h("h3", { class: "qm-section", text: g.played > 4 ? "Last snaps" : "Snap by snap" }), snapList(g.snaps, { most: 4 })) : facts([["Playbook", g.book], ["Timeouts", `You ${g.ours}, them ${g.theirs}`]]),
  ];
}

export function pauseScreen(ctx) {
  const g = ctx.game;
  const sit = g.kind === "situation";
  const sound = soundButton(ctx.sound);
  const lead = button({ label: ctx.lead ? ctx.lead.act : "Resume", kind: "primary", cls: "tv-lead qm-btn-lg", nav: "resume", "data-start": "", glyph: "play", sound: "start", go: ctx.resume }, ctx.lead ? null : key("Esc"));
  const row = (nav, glyph, label, note, go, props = {}) => press(nav, "qm-row", go, props, icon(glyph), h("span", { class: "qm-row-label", text: label }), note ? h("small", { text: note }) : null);
  const done = !!g.done;
  const list = h(
    "nav",
    { class: "qm-rows", "aria-label": "Pause menu", "data-nav-list": "y", "data-nav-grid": "" },
    lead,
    ctx.lead ? h("p", { class: "qm-rows-note", text: ctx.lead.say }) : null,
    done ? row("result", "trophy", "See the result", "", ctx.result) : row("restart", "restart", "Restart", sit ? "From the start" : "From snap 1", ctx.restart),
    sit ? row("daily", "trophy", "Today's five", ctx.dailyNote || "", ctx.daily) : null,
    row("situations", "flag", "Situations", sit ? "Pick another" : `${ctx.count} finishes`, () => ctx.open("situations")),
    row("playbook", "book", "Playbook", g.book, () => ctx.open("playbook")),
    h("hr", { class: "qm-rule" }),
    row("settings", "sliders", "Settings", "", () => ctx.open("settings")),
    row("controls", "pad", "Controls", "", () => ctx.open("controls")),
    ctx.guide && !done ? row("guide", "help", ctx.guide.label, "", ctx.guide.go) : null,
    h("hr", { class: "qm-rule" }),
    row("quit", "quit", "Quit to menu", g.kept ? "Progress saved" : "", ctx.quit, { "data-quiet": "" })
  );
  const now = scroller("qm-now", h("div", { class: "qm-now-in" }, sit ? situationNow(g) : dailyNow(g)));
  const el = h(
    "section",
    { class: "qm-screen qm-pause", "aria-label": "Paused", "data-game": g.kind, onclick: (ev) => ev.target === el && ctx.back() },
    h(
      "div",
      { class: "qm-pause-card" },
      h("header", { class: "qm-pause-top" }, h("h1", {}, icon("pause"), h("span", { text: "Paused" })), g.match && !sit ? h("span", { class: "qm-pause-match" }, teamTag(g.match.us), h("i", { text: g.match.joiner }), teamTag(g.match.them)) : null, h("div", { class: "qm-top-side" }, sound.el, mainLink(ctx))),
      h("div", { class: "qm-pause-body" }, list, now)
    ),
    h("footer", { class: "qm-foot" }, legend([[["↑", "↓"], "Move"], ["Enter", "Select"], ["Esc", "Resume"], ["?", "Controls"]]))
  );
  return { id: "pause", el, still: true, guard: 150, first: () => lead, go: ctx.resume, back: ctx.back, shown: sound.sync, gone: sound.off };
}
