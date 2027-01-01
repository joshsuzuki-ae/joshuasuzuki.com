// The breakdown of a finished play, drawn from result-model.js.
import { chip, stats, notes } from "./result-kit.js";
import { h, kbd, clear } from "../../../js/ui/dom.js";
import { cue, icon } from "./kit.js";
import { breakdownOf } from "./result-model.js";
import { ownCard } from "./result-situation-card.js";
import { pagesOf, pageFor } from "./breakdown-pages.js";
export { chip } from "./result-kit.js";
export { situationCard } from "./result-situation-card.js";
export { pagesOf, pageFor } from "./breakdown-pages.js";

const ICON = { screen: "flag", decision: "target", timing: "clock", reads: "route", defense: "eye", protection: "shield", alert: "shield", notes: "info" };
const man = (who) => h("b", { class: "rs-man", text: who });
const worth = (r) => (r.worth ? h("span", { class: "rs-answer-worth hud-num", dataset: { tier: r.tier }, title: "What this throw grades", text: r.worth }) : null);
const calls = (t) => (t ? h("div", { class: "rs-answer-calls", title: "The call before the snap" }, icon("shield"), h("span", { text: t })) : null);
// A bullet is the usual throw; only the others need naming.
const throwType = (t) => (t && t !== "Bullet" ? t : "");

function figures(list) {
  const el = stats(list);
  if (el) list.forEach((x, i) => x.hint && el.children[i].setAttribute("title", x.hint));
  return el;
}

function answer(a) {
  if (!a) return null;
  return h(
    "div",
    { class: "rs-answer" },
    h("div", { class: "rs-answer-head" }, h("span", { class: "hud-label", text: a.title }), a.under ? h("span", { class: "rs-sub", text: a.under }) : null),
    calls(a.calls),
    a.rows.map((r, i) =>
      h(
        "div",
        { class: `rs-answer-row${r.hit ? " hit" : ""}` },
        man(r.who),
        h("span", { class: "rs-answer-what" }, h("span", { text: r.route || "–" }), h("small", { text: [a.lead || (i && !r.twin ? "Second" : ""), throwType(r.type), r.hit ? "Your throw" : ""].filter(Boolean).join(" · ") })),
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
            r.thrown ? h("span", { class: "rs-thrown", title: "Your throw" }, icon("arc"), h("span", { class: "hud-sr", text: "Thrown" })) : null
          ),
          r.lead
            ? h("span", { class: "rs-read-tags" }, r.tag ? chip(r.tag, r.tone) : null, worth(r), throwType(r.type) ? h("small", { class: "rs-sub", text: r.type }) : null, r.at ? h("span", { class: "rs-answer-at hud-num", text: r.at }) : null)
            : r.tag ? chip(r.tag, r.tone) : null
        ),
        r.open ? h("span", { class: `rs-open ${r.open.word}`, title: "How open he was at release" }, h("i", { vars: { "--fill": r.open.fill.toFixed(2) } }), h("span", { text: r.open.word })) : sec.hasOpen ? h("span", { class: "rs-open none" }) : null,
        r.odds
          ? h("div", { class: "rs-odds hud-num", role: "img", "aria-label": r.odds.map((v, i) => `${sec.columns[i]} ${v}`).join(", ") }, r.odds.map((v) => h("span", { text: v })))
          : sec.hasOdds
            ? h("div", { class: "rs-odds none" }, h("span", { text: "Not in the answer key" }))
            : null
      )
    )
  );
}

function body(sec, title) {
  switch (sec.id) {
    case "decision":
      return [figures(sec.stats), sec.why ? h("p", { class: "rs-why", text: sec.why }) : null, eyes(sec.eyes), answer(sec.answer), notes(sec.notes), sec.basis ? h("p", { class: "rs-basis", text: sec.basis }) : null];
    case "reads":
      return [sec.under || sec.calls ? h("div", { class: "rs-reads-under" }, sec.under ? h("span", { class: "rs-sub", text: sec.under }) : null, calls(sec.calls)) : null, reads(sec, title), notes(sec.notes)];
    case "defense":
      return [
        figures(sec.stats),
        sec.text ? h("p", { class: "rs-text", text: sec.text }) : null,
        sec.key ? h("p", { class: "rs-text rs-key" }, h("strong", { text: "Key" }), " ", sec.key) : null,
        notes(sec.notes),
      ];
    default:
      return [figures(sec.stats), notes(sec.notes)];
  }
}

function section(sec, carried = null) {
  const bad = (v) => !!v && /warn|bad/.test(v.tone);
  const call = sec.verdict || (carried && carried.verdict) || null;
  const beat = sec.timing || null;
  const verdicts = bad(beat) && !bad(call) ? [beat, call] : [call, beat];
  const schedule = sec.schedule || (carried && carried.schedule);
  const table = sec.id === "reads" && sec.hasOdds;
  const title = h(
    "header",
    {},
    table ? null : icon(ICON[sec.id]),
    h("h3", { text: sec.title }),
    sec.name ? h("strong", { class: "rs-def", text: sec.name }) : null,
    sec.disguised ? chip("Disguised", "warn") : null,
    ...verdicts.map((v) => (v ? chip(v.text, v.tone) : null)),
    schedule ? chip(schedule, "good") : null,
    sec.hasOpen && !sec.hasOdds ? h("span", { class: "hud-label", text: "At release" }) : null
  );
  const kids = body(sec, title).filter(Boolean);
  // The table's own heading row carries its title.
  return h("section", { class: `bd-sec bd-${sec.id}`, "aria-label": sec.title }, table ? null : title, kids.length ? h("div", { class: "bd-in" }, kids) : null);
}

function page(p, i, tabbed) {
  const table = p.side.find((x) => x.id === "reads");
  // The read's verdict leads the first column when the table was holding it.
  const carried = table && (table.verdict || table.schedule) ? table : null;
  const first = p.lead[0] && p.lead[0].id === "screen" ? 1 : 0;
  const lead = p.lead.map((x, k) => section(x, k === first && x.id !== "alert" ? carried : null));
  if (carried && (!p.lead[first] || p.lead[first].id === "alert")) lead.splice(first, 0, section({ id: "decision", title: "Decision", verdict: carried.verdict, schedule: carried.schedule, stats: [], notes: [] }));
  const side = p.side.map((x) => section(x === table ? { ...x, verdict: null, schedule: "" } : x));
  const kind = table ? (table.hasOdds ? "table" : "list") : side.length ? "pair" : "solo";
  return h(
    "div",
    {
      class: `bd-page bd-${kind}${lead.length ? "" : " bare"}${i > 0 ? " off" : ""}`,
      id: tabbed ? `bd-page-${p.id}` : null,
      role: tabbed ? "tabpanel" : null,
      "aria-labelledby": tabbed ? `bd-tab-${p.id}` : null,
      dataset: { page: p.id },
      inert: i > 0,
    },
    lead.length ? h("div", { class: "bd-lead" }, lead) : null,
    side.length ? h("div", { class: "bd-side" }, side) : null
  );
}

export function breakdownHead(model, onClose, onPage = null) {
  const pages = pagesOf(model.sections);
  const tabs =
    pages.length > 1
      ? h(
          "div",
          { class: "bd-tabs", role: "tablist", "aria-label": "Breakdown" },
          pages.map((p, i) =>
            h(
              "button",
              {
                class: "bd-tab",
                type: "button",
                role: "tab",
                id: `bd-tab-${p.id}`,
                "aria-controls": `bd-page-${p.id}`,
                "aria-selected": String(i === 0),
                "aria-keyshortcuts": "E",
                dataset: { tab: p.id },
                onclick: (ev) => {
                  // A clicked tab lets go, so Enter still moves the game on.
                  if (ev.detail) ev.currentTarget.blur();
                  if (onPage) onPage(i);
                },
              },
              h("span", { text: p.label }),
              p.name ? h("span", { class: "bd-tab-cov", text: p.name }) : null,
              p.flag ? h("i", { class: `bd-flag ${p.flag}`, "aria-hidden": "true" }) : null
            )
          )
        )
      : h("span", { class: "hud-label bd-label", text: "Breakdown" });
  return [
    tabs,
    pages.length > 1 ? h("span", { class: "bd-key", "aria-hidden": "true", title: "Switch tab (E)" }, kbd("E")) : null,
    h("div", { class: "rs-head-title" }, model.grade.value === null ? h("span", { class: "rs-sub", text: "Not graded" }) : null, model.play ? h("strong", { text: model.play }) : null),
    h("button", { class: "hud-btn quiet sm icon rs-close", type: "button", "aria-label": "Close breakdown", title: "Close (B)", onclick: onClose }, icon("close")),
  ].filter(Boolean);
}

export function breakdownBody(model) {
  const pages = pagesOf(model.sections);
  return h(
    "div",
    { class: "rs-body bd", dataset: { tier: model.grade.tier } },
    pages.map((p, i) => page(p, i, pages.length > 1))
  );
}

// The side panel: the breakdown, or a drive's card alone.
export function createPanel(host) {
  const { app, panel, scroll, foot } = host;
  const head = h("div", { class: "rs-head" });
  let card = null;
  let cardFor = null;
  let at = 0;

  const count = () => (card ? card.children.length : 0);

  function turn(i) {
    if (!card || i === at || i < 0 || i >= count()) return;
    at = i;
    cue("tab");
    [...card.children].forEach((p, k) => {
      p.classList.toggle("off", k !== i);
      p.inert = k !== i;
    });
    const focused = head.contains(document.activeElement) && document.activeElement.getAttribute("role") === "tab";
    head.querySelectorAll("[role=tab]").forEach((t, k) => {
      t.setAttribute("aria-selected", String(k === i));
      if (k === i && focused) t.focus();
    });
    scroll.scrollTop = 0;
    // The game works out whether more lies below on a scroll.
    scroll.dispatchEvent(new Event("scroll"));
  }

  function breakdown(s, entry) {
    if (cardFor !== entry) {
      const model = breakdownOf(s, entry, { eyes: host.eyes(s), mode: app && app.game ? app.game.mode : "" });
      cardFor = entry;
      at = 0;
      card = breakdownBody(model);
      clear(head).append(...breakdownHead(model, () => host.toggleBreakdown(), turn));
      panel.dataset.tier = model.grade.tier;
    }
    return card;
  }

  // Put the cards in the side panel. The same breakdown stays as it is,
  // scrolled where it was. True when something new went in.
  function fill(cards, own) {
    panel.classList.toggle("rs-panel", !!own);
    panel.classList.toggle("rs-drive", !own);
    if (own) {
      if (head.parentNode !== panel) panel.prepend(head);
    } else {
      head.remove();
      delete panel.dataset.tier;
    }
    if (scroll.parentNode !== panel) panel.append(scroll, foot);
    const list = cards.filter(Boolean).map((el) => ownCard(app, el));
    if (own && scroll.firstChild === own) {
      const rest = [...scroll.children].slice(1);
      const want = list.slice(1);
      if (rest.map((e) => e.outerHTML).join() !== want.map((e) => e.outerHTML).join()) {
        for (const e of rest) e.remove();
        scroll.append(...want);
      }
      return false;
    }
    clear(scroll).append(...list);
    scroll.scrollTop = 0;
    return true;
  }

  // True when the key was the panel's.
  function key(code, take) {
    if (panel.hidden || !panel.classList.contains("rs-panel")) return false;
    if (code === "ArrowUp" || code === "ArrowDown" || code === "PageUp" || code === "PageDown") {
      const up = code.endsWith("Up");
      take(() => {
        const by = code.startsWith("Page") ? Math.max(90, scroll.clientHeight - 24) : 60;
        scroll.scrollBy({ top: up ? -by : by });
      }, true);
      return true;
    }
    const to = pageFor(code, at, count());
    if (to >= 0) {
      take(() => turn(to));
      return true;
    }
    return false;
  }

  return { breakdown, fill, key };
}
