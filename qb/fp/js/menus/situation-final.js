// The end of a situation.
import { h, icon, button, wearVars, over, teamTag, stats, tabs } from "./kit.js";
import { cue } from "./bridge.js";
import { scoreboard, snapList, finalScreen } from "./parts.js";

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
