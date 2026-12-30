// The start menu: a board of tiles around a window onto the stadium.
import { h, icon, button, wearVars, mark, over, chip, pips, level, fieldStrip, legend } from "./kit.js";
import { situationGroups, plural } from "./model.js";
import { spoken, press, soundButton, mainLink, matchupSlabs, playArt, meters, copyButton, shareBox } from "./parts.js";
import { backdropWindow } from "./backdrop-view.js";

const SKY = { wind: "wind", rain: "rain", snow: "snow" };

const head = (glyph, text, note = null) => h("span", { class: "qm-tile-head" }, h("span", { class: "qm-tile-label" }, icon(glyph), h("span", { text })), note);
const more = (text) => h("span", { class: "qm-tile-go" }, h("span", { text }), icon("next"));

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
  const win = backdropWindow(ctx.book);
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
