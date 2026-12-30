// The end of a game: the Daily's grade and a situation's final whistle.
import { h, icon, button, link, setLabel, wearVars, over, chip, pips, grade, teamTag, stats, mark, tabs, legend, scroller, scrollKeys, countUp } from "./kit.js";
import { scoreboard } from "./pickers.js";
import { cue } from "./bridge.js";

export const snapList = (snaps, { why = false, most = Infinity } = {}) =>
  h(
    "ol",
    { class: "qm-snaps" },
    snaps.slice(-most).map((x, i) =>
      h(
        "li",
        { "data-tier": x.tier, vars: { "--i": String(Math.min(i, 10)) } },
        h("span", { class: "qm-snap-n", text: String(x.n) }),
        grade(x.grade, x.tier),
        h("span", { class: "qm-snap-play" }, h("b", { text: x.play }), x.coverage ? h("small", { text: `vs ${x.coverage}` }) : null, why && x.why ? h("em", { text: x.why }) : null),
        h("span", { class: "qm-snap-out" }, h("b", { text: x.outcome }), x.label ? h("small", { text: x.label }) : null)
      )
    )
  );

// Copies `text`, and says on the button whether it did.
export function copyButton(text, { label = "Copy result", kind = "", nav = "copy", cls = "", fallback = null } = {}) {
  let timer = 0;
  const say = (words, ok) => {
    setLabel(b, words);
    b.dataset.state = ok ? "done" : "failed";
    if (!ok) cue("error");
    clearTimeout(timer);
    timer = setTimeout(() => (setLabel(b, label), delete b.dataset.state), 2200);
  };
  const failed = () => {
    say("Can't copy here", false);
    if (fallback) fallback(text);
  };
  const b = button({ label, kind, nav, cls, glyph: "copy", go: () => {
    if (!navigator.clipboard || !navigator.clipboard.writeText) return failed();
    navigator.clipboard.writeText(text).then(() => say("Copied", true), failed);
  } });
  b.setAttribute("aria-live", "polite");
  return b;
}

// Where copying isn't allowed the words are shown to copy by hand.
export function shareBox() {
  const el = h("textarea", { class: "qm-share", readonly: true, rows: "3", "aria-label": "Your result", hidden: true });
  return { el, show: (text) => ((el.value = text), (el.hidden = false), el.focus(), el.select()) };
}

const top = (words) => h("header", { class: "qm-final-top" }, mark(), h("p", { class: "qm-final-where" }, h("b", { text: "Final" }), h("span", { text: words })));

function finalScreen({ id, marker, tone, label, where, lead, body, acts, again, back, bar = null, stop = null }) {
  const box = scroller("qm-final-scroll", body);
  const el = h(
    "section",
    { class: `qm-screen qm-final qm-${id}`, "data-tone": tone, "aria-label": label },
    // (The game's sound knows an end screen by this class.)
    h("i", { class: marker, hidden: true }),
    top(where),
    h("div", { class: "qm-final-main" }, h("div", { class: "qm-final-lead" }, lead), h("div", { class: "qm-final-body" }, bar ? bar.el : null, box)),
    h("footer", { class: "qm-final-foot" }, h("div", { class: "qm-acts", "data-nav-list": "x" }, acts), legend([[["←", "→"], "Move"], [["↑", "↓"], "Scroll"], bar ? [["Q", "E"], "Tab"] : null, ["Esc", "Menu"]]))
  );
  const scroll = scrollKeys(box);
  return {
    id,
    el,
    guard: 450,
    still: true,
    first: () => acts[0],
    go: again,
    back,
    tab: bar ? (d) => bar.turn(d) : null,
    gone: stop,
    box,
    keys(ev, code, focus) {
      if (focus && focus.tagName === "TEXTAREA") return code !== "Tab";
      if (focus && bar && bar.el.contains(focus)) {
        if (code !== "ArrowDown") return false;
        ev.preventDefault();
        acts[0].focus({ preventScroll: true });
        return true;
      }
      return scroll(ev, code);
    },
  };
}

export function dailyFinalScreen(f, { again, menu, href, share }) {
  const num = h("span", { class: "qm-final-num", text: f.text });
  const out = shareBox();
  const meter = f.best === null ? null : h("div", { class: "qm-gauge", "aria-hidden": "true", vars: { "--got": `${Math.max(0, Math.min(100, f.grade))}%`, "--best": `${Math.max(0, Math.min(100, f.best))}%` } }, h("i"), h("b"));
  const lead = [
    h("div", { class: "qm-kicker" }, over(f.replay ? "Replay grade" : "Your grade"), f.perfect ? chip("Perfect day", "good") : null),
    h("h1", { class: "qm-final-grade", "aria-label": `${f.replay ? "Replay: " : ""}${f.text}, ${f.band}` }, num, h("span", { class: "qm-final-band", text: f.band })),
    meter,
    f.ceiling ? h("p", { class: "qm-final-note", text: f.ceiling }) : null,
    f.kept ? h("p", { class: "qm-final-kept", text: f.kept }) : null,
    pips(f.snaps.map((x) => x.tier)),
    stats(f.stats),
    out.el,
  ];
  const body = h("div", {}, h("h2", { class: "qm-section", text: "Snap by snap" }), snapList(f.snaps, { why: true }));
  const acts = [
    button({ label: "Play it again", kind: "primary", nav: "again", glyph: "restart", sound: "start", hint: "Space", go: again }),
    copyButton(share, { fallback: out.show }),
    button({ label: "Menu", nav: "menu", sound: "back", go: menu }),
    link({ label: "Main game", href, kind: "ghost" }),
  ];
  let stop = () => {};
  const s = finalScreen({ id: "final-daily", marker: "fp-final", tone: f.tone, label: "Daily result", where: [f.over, f.book].filter(Boolean).join(" · "), lead, body, acts, again, back: () => (cue("back"), menu()), stop: () => stop() });
  s.shown = (back2) => {
    if (!back2 && f.grade !== null) stop = countUp(num, f.grade);
  };
  return s;
}

export function situationFinalScreen(f, { again, another, daily, menu }) {
  const lead = [
    h("div", { class: "qm-verdict" }, icon(f.tone === "good" ? "trophy" : f.tone === "even" ? "flag" : "clock"), h("span", { text: f.text })),
    h("h1", { class: f.reason.length > 60 ? "qm-title qm-title-long" : "qm-title", text: f.reason }),
    scoreboard(f.us, f.them, { mid: [h("b", { text: "Final" })] }),
    h("div", { class: "qm-final-read", "data-tone": f.gradeTone }, f.grade === null ? null : h("b", { text: f.grade }), h("span", {}, over("Read & clock grade"), h("span", { text: f.band }))),
    f.snaps.length ? stats(f.stats) : null,
  ];
  const parts = [];
  if (f.drives.length) {
    parts.push({
      id: "drives",
      name: "Possessions",
      count: f.drives.length,
      el: () =>
        h(
          "ol",
          { class: "qm-drives" },
          f.drives.map((d, i) => h("li", { vars: { ...wearVars(d.team), "--i": String(Math.min(i, 10)) }, "data-ours": d.ours ? "" : null }, teamTag(d.team), h("span", {}, h("b", { text: d.text }), [d.plays, d.extra].filter(Boolean).length ? h("small", { text: [d.plays, d.extra].filter(Boolean).join(" · ") }) : null), d.points ? h("strong", { text: d.points }) : null))
        ),
    });
  }
  if (f.snaps.length) parts.push({ id: "snaps", name: "Snaps", count: f.snaps.length, el: () => snapList(f.snaps, { why: true }) });
  if (f.real) parts.push({ id: "real", name: "In the real game", el: () => h("div", { class: "qm-real" }, over(f.real.head), h("p", { class: "qm-prose", text: f.real.text })) });
  const only = parts.length === 1 ? h("h2", { class: "qm-section", text: parts[0].name }) : null;
  const body = h("div", { class: "qm-final-part" }, only, parts.length ? parts[0].el() : h("p", { class: "qm-prose", text: "No plays were run." }));
  let s = null;
  const bar = parts.length > 1 ? tabs(parts, parts[0].id, (id) => {
    body.replaceChildren(parts.find((p) => p.id === id).el());
    s.box.scrollTop = 0;
    requestAnimationFrame(s.box.sync);
  }, "Game recap") : null;
  const acts = [
    button({ label: "Play it again", kind: "primary", nav: "again", glyph: "restart", sound: "start", hint: "Space", go: again }),
    button({ label: "Another situation", nav: "situations", go: another }),
    button({ label: "Today's five", nav: "daily", sound: "start", go: daily }),
    button({ label: "Menu", nav: "menu", kind: "ghost", sound: "back", go: menu }),
  ];
  s = finalScreen({ id: "final-situation", marker: "sit-summary", tone: f.tone, label: "Situation result", where: [f.title, f.event].filter(Boolean).join(" · "), lead, body, acts, again, back: () => (cue("back"), menu()), bar });
  return s;
}
