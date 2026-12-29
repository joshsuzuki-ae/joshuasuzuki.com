// The breakdown of a finished play, drawn from result-model.js.
import { h } from "../../../js/ui/dom.js";
import { icon } from "./kit.js";

const ICON = { decision: "target", timing: "clock", reads: "route", defense: "eye", protection: "shield", notes: "info" };

export const chip = (text, tone = "") => h("span", { class: `rs-chip${tone ? ` ${tone}` : ""}`, text });

const stats = (list) =>
  list && list.length
    ? h(
        "dl",
        { class: "rs-stats" },
        list.map((x) => h("div", { class: `rs-stat${x.tone ? ` ${x.tone}` : ""}` }, h("dt", { text: x.label }), h("dd", { class: "hud-num", text: x.value })))
      )
    : null;

const notes = (list) => (list && list.length ? h("ul", { class: "rs-notes" }, list.map((n) => h("li", { text: n }))) : null);

const man = (who) => h("b", { class: "rs-man", text: who });

function answer(a) {
  if (!a) return null;
  return h(
    "div",
    { class: "rs-answer" },
    h("div", { class: "rs-answer-head" }, h("span", { class: "hud-label", text: a.title }), a.under ? h("span", { class: "rs-sub", text: a.under }) : null),
    a.calls ? h("div", { class: "rs-answer-calls" }, icon("shield"), h("span", { text: a.calls })) : null,
    a.rows.map((r, i) =>
      h(
        "div",
        { class: `rs-answer-row${r.hit ? " hit" : ""}` },
        man(r.who),
        h("span", { class: "rs-answer-what" }, h("span", { text: r.route || "–" }), h("small", { text: [a.lead || (i ? "Second choice" : ""), r.type, r.hit ? "Your throw" : ""].filter(Boolean).join(" · ") })),
        r.at ? h("span", { class: "rs-answer-at hud-num", text: r.at }) : null,
        r.worth ? h("span", { class: "rs-answer-worth hud-num", text: r.worth }) : null
      )
    ),
    notes(a.notes)
  );
}

function eyes(e) {
  if (!e) return null;
  return h("div", { class: `rs-eyes${e.good ? " good" : ""}`, dataset: { eyes: e.kind } }, icon("eye"), h("p", {}, h("strong", { text: "Eyes" }), " ", e.text));
}

function reads(sec) {
  const head = sec.hasOdds ? h("div", { class: "rs-odds rs-odds-head", "aria-hidden": "true" }, sec.columns.map((c) => h("span", { text: c }))) : null;
  return h(
    "div",
    { class: "rs-reads" },
    head,
    sec.rows.map((r) =>
      h(
        "div",
        { class: `rs-read${r.thrown ? " thrown" : ""}` },
        h(
          "div",
          { class: "rs-read-top" },
          man(r.who),
          h("span", { class: "rs-read-route", text: r.route }),
          r.thrown ? h("span", { class: "rs-thrown" }, icon("arc"), "Thrown") : null,
          r.tag ? chip(r.tag, r.tone) : null,
          r.open ? h("span", { class: `rs-open ${r.open.word}`, title: "How open he was at release" }, h("i", { vars: { "--fill": r.open.fill.toFixed(2) } }), h("span", { text: r.open.word })) : null
        ),
        r.odds ? h("div", { class: "rs-odds hud-num" }, r.odds.map((v, i) => h("span", {}, h("span", { class: "hud-sr", text: `${sec.columns[i]} ` }), v))) : null
      )
    ),
    h("p", { class: "rs-legend", text: [sec.hasOdds ? "Odds from the answer key; yds per throw." : "", sec.hasOpen ? "Bars: openness at release." : ""].filter(Boolean).join(" ") })
  );
}

function body(sec) {
  switch (sec.id) {
    case "decision":
      return [sec.why ? h("p", { class: "rs-why", text: sec.why }) : null, eyes(sec.eyes), stats(sec.stats), answer(sec.answer), notes(sec.notes), sec.basis ? h("p", { class: "rs-basis", text: sec.basis }) : null];
    case "reads":
      return reads(sec);
    case "defense":
      return [
        stats(sec.stats),
        sec.text ? h("p", { class: "rs-text", text: sec.text }) : null,
        sec.key ? h("div", { class: "rs-key" }, h("span", { class: "hud-label", text: "Key defender" }), h("p", { class: "rs-text", text: sec.key })) : null,
        notes(sec.notes),
      ];
    default:
      return [stats(sec.stats), notes(sec.notes)];
  }
}

// The grade's place on the -2..+2 scale.
function scale(g) {
  if (g.value === null) return h("span", { class: "rs-sub", text: "Not graded" });
  const at = (Math.max(-2, Math.min(2, g.value)) + 2) / 4;
  return h(
    "div",
    { class: "rs-scale", role: "img", "aria-label": `Play grade ${g.text} on a scale from -2 to +2` },
    h("span", { text: "-2" }),
    h("i", { vars: { "--at": `${(at * 100).toFixed(1)}%` } }),
    h("span", { text: "+2" })
  );
}

export function breakdownHead(model, onClose) {
  return [
    h("div", { class: "rs-head-title" }, h("span", { class: "hud-label", text: "Breakdown" }), model.play ? h("strong", { text: model.play }) : null),
    scale(model.grade),
    h("button", { class: "hud-btn quiet sm icon rs-close", type: "button", "aria-label": "Close breakdown", title: "Close (B)", onclick: onClose }, icon("close")),
  ];
}

const lines = (t) => (t ? Math.ceil(t.length / 52) : 0);

// Roughly how tall a section draws, in lines, to deal them into two columns.
function weight(sec) {
  let n = 3 + (sec.stats && sec.stats.length ? 3 : 0) + lines(sec.why) + lines(sec.basis) + lines(sec.text);
  for (const t of sec.notes || []) n += lines(t);
  if (sec.answer) n += 2 + sec.answer.rows.length * 2 + (sec.answer.calls ? 1 : 0) + sec.answer.notes.reduce((a, t) => a + lines(t), 0);
  if (sec.eyes) n += 1 + lines(sec.eyes.text);
  if (sec.rows) n += 2 + sec.rows.length * (sec.hasOdds ? 2.4 : 1.6);
  if (sec.key) n += 1.5 + lines(sec.key);
  return n;
}

// Which column each section goes in: the first two lead a column each and
// the rest fill the shorter one.
export function columnsOf(sections) {
  const tall = [0, 0];
  return sections.map((sec, i) => {
    const c = i < 2 ? i : tall[1] < tall[0] ? 1 : 0;
    tall[c] += weight(sec);
    return c;
  });
}

export function breakdownBody(model) {
  const cols = [h("div", { class: "rs-col" }), h("div", { class: "rs-col" })];
  const where = columnsOf(model.sections);
  model.sections.forEach((sec, i) =>
    cols[where[i]].append(
      h(
        "section",
        { class: `rs-sec rs-sec-${sec.id}`, "aria-label": sec.title, vars: { "--rs-i": i } },
        h("header", {}, icon(ICON[sec.id]), h("h3", { text: sec.title }), sec.name ? h("strong", { class: "rs-def", text: sec.name }) : null, sec.disguised ? chip("Disguised", "warn") : null, sec.verdict ? chip(sec.verdict.text, sec.verdict.tone) : null),
        body(sec)
      )
    )
  );
  return h("div", { class: "rs-body", dataset: { tier: model.grade.tier } }, cols);
}
