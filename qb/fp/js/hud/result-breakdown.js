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
const worth = (r) => (r.worth ? h("span", { class: "rs-answer-worth hud-num", dataset: { tier: r.tier }, title: "What this throw grades", text: r.worth }) : null);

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
        worth(r)
      )
    ),
    notes(a.notes)
  );
}

function eyes(e) {
  if (!e) return null;
  return h("div", { class: `rs-eyes${e.good ? " good" : ""}`, dataset: { eyes: e.kind } }, icon("eye"), h("p", {}, h("strong", { text: "Eyes" }), " ", e.text));
}

function reads(sec, title) {
  const head = sec.hasOdds
    ? h(
        "div",
        { class: "rs-read rs-read-head" },
        title,
        sec.hasOpen ? h("span", { class: "rs-open-head", "aria-hidden": "true", text: "At release" }) : null,
        h("div", { class: "rs-odds", "aria-hidden": "true" }, sec.columns.map((c) => h("span", { text: c })))
      )
    : null;
  return h(
    "div",
    { class: `rs-reads${sec.hasOdds ? " wide" : ""}${sec.hasOpen ? " seen" : ""}` },
    head,
    sec.rows.map((r) =>
      h(
        "div",
        { class: `rs-read${r.thrown ? " thrown" : ""}${r.lead ? " lead" : ""}` },
        h(
          "div",
          { class: "rs-read-top" },
          h(
            "span",
            { class: "rs-read-who" },
            man(r.who),
            h("span", { class: "rs-read-route", text: r.route }),
            r.thrown ? h("span", { class: "rs-thrown", title: "Your throw" }, icon("arc"), h("span", { text: "Thrown" })) : null
          ),
          r.lead
            ? h("span", { class: "rs-read-tags" }, r.tag ? chip(r.tag, r.tone) : null, worth(r), r.type ? h("small", { class: "rs-sub", text: r.type }) : null, r.at ? h("span", { class: "rs-answer-at hud-num", text: r.at }) : null)
            : r.tag ? chip(r.tag, r.tone) : null
        ),
        r.open ? h("span", { class: `rs-open ${r.open.word}`, title: "How open he was at release" }, h("i", { vars: { "--fill": r.open.fill.toFixed(2) } }), h("span", { text: r.open.word })) : sec.hasOpen ? h("span", { class: "rs-open none" }) : null,
        r.odds ? h("div", { class: "rs-odds hud-num", role: "img", "aria-label": r.odds.map((v, i) => `${sec.columns[i]} ${v}`).join(", ") }, r.odds.map((v) => h("span", { text: v }))) : sec.hasOdds ? h("div", { class: "rs-odds none" }) : null
      )
    )
  );
}

function body(sec, title) {
  switch (sec.id) {
    case "decision":
      return [sec.why ? h("p", { class: "rs-why", text: sec.why }) : null, eyes(sec.eyes), stats(sec.stats), answer(sec.answer), notes(sec.notes), sec.basis ? h("p", { class: "rs-basis", text: sec.basis }) : null];
    case "reads":
      return [reads(sec, title), notes(sec.notes)];
    case "defense":
      return [
        stats(sec.stats),
        sec.text ? h("p", { class: "rs-text", text: sec.text }) : null,
        sec.key ? h("p", { class: "rs-text rs-key" }, h("strong", { text: "Key" }), " ", sec.key) : null,
        notes(sec.notes),
      ];
    default:
      return [stats(sec.stats), notes(sec.notes)];
  }
}

// The grade's place on the -2..+2 scale, a pip for each half point.
function scale(g) {
  if (g.value === null) return h("span", { class: "rs-sub", text: "Not graded" });
  const at = Math.round(Math.max(-2, Math.min(2, g.value)) * 2);
  const pips = [];
  for (let i = -4; i <= 4; i++) {
    const on = i === 0 || (at > 0 ? i > 0 && i <= at : i < 0 && i >= at);
    pips.push(h("i", { class: on ? "on" : "" }));
  }
  return h("div", { class: "rs-scale", role: "img", "aria-label": `Decision grade ${g.text} on a scale from -2 to +2` }, h("span", { text: "-2" }), h("span", { class: "rs-pips" }, pips), h("span", { text: "+2" }));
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
  if (sec.rows) n += 1 + sec.rows.length * 1.6;
  if (sec.key) n += lines(sec.key);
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

// The table of reads runs the panel's whole width, with what matters more
// above it and the rest below.
export function bandsOf(sections) {
  const at = sections.findIndex((x) => x.id === "reads" && x.hasOdds);
  if (at < 0) return [sections];
  return [sections.slice(0, at), [sections[at]], sections.slice(at + 1)].filter((b) => b.length);
}

function section(sec, i) {
  const bad = (v) => !!v && /warn|bad/.test(v.tone);
  const verdicts = bad(sec.timing) && !bad(sec.verdict) ? [sec.timing, sec.verdict] : [sec.verdict, sec.timing];
  const title = h(
    "header",
    {},
    icon(ICON[sec.id]),
    h("h3", { text: sec.title }),
    sec.name ? h("strong", { class: "rs-def", text: sec.name }) : null,
    sec.disguised ? chip("Disguised", "warn") : null,
    sec.schedule ? chip(sec.schedule, "good") : null,
    ...verdicts.map((v) => (v ? chip(v.text, v.tone) : null)),
    sec.hasOpen && !sec.hasOdds ? h("span", { class: "hud-label", text: "At release" }) : null
  );
  // The table's own heading row carries its title.
  const table = sec.id === "reads" && sec.hasOdds;
  return h("section", { class: `rs-sec rs-sec-${sec.id}`, "aria-label": sec.title, vars: { "--rs-i": i } }, table ? null : title, h("div", { class: "rs-sec-body" }, body(sec, title)));
}

export function breakdownBody(model) {
  const at = (sec) => section(sec, model.sections.indexOf(sec));
  const bands = bandsOf(model.sections).map((band) => {
    if (band.length === 1) return h("div", { class: "rs-band one" }, at(band[0]));
    const cols = [h("div", { class: "rs-col" }), h("div", { class: "rs-col" })];
    const where = columnsOf(band);
    band.forEach((sec, i) => cols[where[i]].append(at(sec)));
    return h("div", { class: "rs-band" }, cols);
  });
  return h("div", { class: "rs-body", dataset: { tier: model.grade.tier } }, bands);
}

// ------------------------------------------------------------- Situation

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
