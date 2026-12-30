// The Situation card, drawn from result-situation.js.
import { chip, stats, notes } from "./result-kit.js";
import { h } from "../../../js/ui/dom.js";
import { icon } from "./kit.js";
import { situationOf } from "./result-situation.js";
import { stepAside } from "./sidecard-tape.js";

const side = (code, n) =>
  h("span", { class: "rs-sit-side" }, h("b", { text: code }), h("span", { class: "rs-sit-pips", "aria-hidden": "true" }, [0, 1, 2].map((i) => h("i", { class: i < n ? "on" : "" }))));

function timeouts(t) {
  if (!t) return null;
  return h(
    "div",
    { class: "rs-stat rs-sit-to" },
    h("dt", { text: "Timeouts" }),
    h("dd", { role: "img", "aria-label": `${t.us} ${t.mine}, ${t.them} ${t.theirs}` }, side(t.us, t.mine), side(t.them, t.theirs))
  );
}

// The Situation's card: alone beside the field, or a strip under the breakdown.
export function situationCard(m) {
  const need = m.need.text ? chip(m.need.text, m.need.tone) : null;
  const facts = m.timeouts ? h("dl", { class: "rs-stats rs-sit-facts" }, timeouts(m.timeouts), h("div", { class: "rs-stat" }, h("dt", { text: "Tempo" }), h("dd", { text: m.tempo }))) : null;
  if (m.compact) {
    return h(
      "section",
      { class: "rs-sec rs-sit compact", "aria-label": "Situation" },
      h("header", {}, icon("flag"), h("h3", { text: "Situation" }), h("strong", { class: "rs-def", text: m.name }), need),
      h("div", { class: "rs-sec-body" }, facts)
    );
  }
  const g = m.grade;
  return h(
    "section",
    { class: "rs-sit", "aria-label": "Situation" },
    m.news.map((n) => h("div", { class: `rs-sit-news ${n.tone}` }, h("strong", { text: n.title }), notes(n.lines))),
    h(
      "header",
      { class: "rs-sit-head" },
      h("div", { class: "rs-sit-top" }, h("span", { class: "hud-label", text: m.event || "Situation" }), need),
      h("h3", { text: m.name })
    ),
    m.intro ? h("p", { class: "rs-text", text: m.intro }) : null,
    facts,
    m.stats.length
      ? h(
          "div",
          { class: "rs-sit-day", dataset: { tier: g ? g.tier : "none" } },
          g ? h("div", { class: "rs-sit-grade" }, h("span", { class: "hud-label", text: "QB grade" }), h("b", { class: "hud-num", text: g.text }), h("span", { text: g.band })) : null,
          stats(m.stats)
        )
      : null
  );
}


// The main game's Situation card gives way to the HUD's own.
export function ownCard(app, el) {
  if (!el || !el.classList.contains("sit-panel") || !app.game || !app.game.sitGame) return el;
  stepAside(app);
  return situationCard(situationOf(app.game, { compact: el.classList.contains("sit-panel-compact") }));
}
