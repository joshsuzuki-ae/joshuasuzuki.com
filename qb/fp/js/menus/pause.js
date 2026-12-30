// The pause menu: one panel over the stopped game.
import { h, icon, key, button, over, pips, teamTag, stats, fieldStrip, legend, scroller } from "./kit.js";
import { spoken, press, soundButton, mainLink, matchupSlabs, scoreboard, snapList } from "./parts.js";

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
