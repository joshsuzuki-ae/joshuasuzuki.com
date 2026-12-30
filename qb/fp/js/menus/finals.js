// The end of the Daily.
import { h, button, link, over, chip, pips, stats, countUp } from "./kit.js";
import { cue } from "./bridge.js";
import { snapList, copyButton, shareBox, finalScreen } from "./parts.js";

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
