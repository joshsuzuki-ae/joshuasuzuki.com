// What the sideline card holds between possessions: a row for each drive
// and where the ball goes next, or the view's own lines when the game
// doesn't hold the drives behind them.
import { h } from "../../../js/ui/dom.js";
import { boardColors } from "../../../js/gameday/scoreboard.js";
import { sidelineModel } from "./sideline-model.js";

function colors(team) {
  const c = boardColors({ primary: team.primary || "#1c3b73", secondary: team.secondary || "#c8ccd2" });
  return { "--sl-team": c.ground, "--sl-edge": c.trim };
}

const stat = (value, one, many = one) =>
  value === null || value === "" ? null : h("span", { class: "sl-stat" }, h("b", { text: String(value) }), " ", h("i", { text: value === 1 ? one : many }));

function driveRow(d, m) {
  const team = (side) => m.teams[side === "us" ? 0 : 1];
  const p = d.points, other = p && p.by !== d.side;
  return h(
    "div",
    { class: "sl-drive", "data-side": d.side, "data-tone": d.tone || null, vars: colors(team(d.side)) },
    h("span", { class: "sl-team", text: team(d.side).abbr }),
    h("span", { class: "sl-what" }, h("b", { class: "sl-title", text: d.title }), h("span", { class: "sl-detail", text: d.detail })),
    h("span", { class: "sl-stats" }, stat(d.plays, "play", "plays"), stat(d.yards, "yd", "yds"), stat(d.time, "time")),
    p
      ? h("span", { class: "sl-pts", "data-tone": p.tone }, other ? h("i", { text: team(p.by).abbr }) : null, h("b", { text: `+${p.n}` }))
      : h("span", { class: "sl-pts", "aria-hidden": "true" })
  );
}

// The field from the player's goal line on the left, with the ball on it.
function field(next, m) {
  if (next.los === null) return null;
  const at = Math.max(0, Math.min(100, next.los));
  return h(
    "span",
    { class: "sl-field", "aria-hidden": "true", "data-side": next.side, vars: { ...colors(m.teams[next.side === "them" ? 1 : 0]), "--sl-at": `${at}%` } },
    h("i", { class: "sl-gain" }),
    h("i", { class: "sl-ball" })
  );
}

function nextRow(next, m) {
  return h(
    "div",
    { class: "sl-next", "data-side": next.side || null },
    h(
      "span",
      { class: "sl-where" },
      h("span", { class: "sl-label" }, next.label, next.note && next.los !== null ? h("span", { class: "sl-how", text: ` · ${next.note}` }) : null),
      h("span", { class: "sl-spot" }, h("b", { class: "sl-down", text: next.main }), next.spot ? h("b", { class: "sl-yard", text: next.spot }) : null)
    ),
    next.note && next.los === null ? h("span", { class: "sl-note", text: next.note }) : null,
    field(next, m)
  );
}

// `view` is app.sideline: { kind, tag, lines, board }.
export function cardParts(view, app) {
  const m = sidelineModel(view, app);
  if (!m) {
    return [
      h("span", { class: "sit-sl-tag", text: view.tag }),
      ...(view.lines || []).filter(Boolean).map((line) => h("p", { text: line })),
    ];
  }
  return [
    h(
      "div",
      { class: "sl-card", "data-kind": m.kind, "data-rows": String(m.drives.length) },
      h(
        "div",
        { class: "sl-head" },
        h("span", { class: "sit-sl-tag", text: m.heading }),
        m.score ? h("span", { class: "sl-stand", "data-tone": m.score.tone || null, text: m.score.words }) : null
      ),
      h("div", { class: "sl-drives" }, m.drives.map((d) => driveRow(d, m))),
      nextRow(m.next, m)
    ),
  ];
}
