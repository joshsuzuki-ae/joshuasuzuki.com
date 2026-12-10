// The HUD's cards for the first-person view: the call in the huddle and the
// grade after the play, built from the same data and classes as the main
// game's panels (../../js/ui/panels.js).
import { CONCEPTS, DROPS, FORMATIONS } from "../../js/sim/offense.js";
import { shellLabel } from "../../js/sim/defense.js";
import { downLabel, describeSpot } from "../../js/sim/field.js";
import { h } from "../../js/ui/dom.js";

export const READ_COLORS = ["#ef5b3a", "#3b82f6", "#16a36f", "#a855f7", "#e0458f", "#d4a017"];

export function situationLine(sc) {
  const dd = `${downLabel(sc.down)} & ${sc.los + sc.togo >= 100 ? "Goal" : Math.max(1, Math.round(sc.togo))}`;
  const spot = describeSpot(sc.los);
  return { dd, spot: spot.charAt(0).toUpperCase() + spot.slice(1) };
}

export function weatherLabel(w) {
  const name = { clear: "Clear", wind: "Windy", rain: "Rain", snow: "Snow" }[w.kind];
  if (w.mph < 5) return name;
  const { x, y } = w.wind;
  const dir = Math.abs(y) >= Math.abs(x) ? (y > 0 ? "at your back" : "in your face") : x > 0 ? "left to right" : "right to left";
  return `${name}, ${w.mph} mph ${dir}`;
}

export const readColor = (n) => READ_COLORS[(n - 1) % READ_COLORS.length];

// The helper cards for the huddle: the situation, the call and the reads.
// `names` maps a player's id to his route's name.
export function huddleCards(s, sc, names) {
  const sit = situationLine({ ...sc, down: s.down, togo: s.togo, los: s.los });
  const c = CONCEPTS[s.concept];
  const f = FORMATIONS[s.formation];
  const score = sc.score === 0 ? "Tied" : `${sc.score > 0 ? "Up" : "Down"} ${Math.abs(sc.score)}`;
  return [
    h(
      "div",
      { class: "card" },
      h("h2", { text: `${sit.dd} on ${sit.spot.toLowerCase()}` }),
      h("div", { class: "sub", text: `${score}, ${sc.clock} left in ${sc.quarter}` }),
      h("div", { class: "sub" }, h("b", { text: sc.play && !s.killed ? sc.play.name : c.name }), ` from ${f.name} ${s.dir > 0 ? "Right" : "Left"} · ${DROPS[s.dropKey].name}`)
    ),
    h(
      "div",
      { class: "card" },
      h("h3", { text: "The call" }),
      h("div", { class: "call" }, s.call.map((tk) => h("span", { class: `tok tok-${tk.kind}`, text: tk.text, title: tk.gloss }))),
      sc.tip ? h("div", { class: "tip" }, h("span", { text: "\u{1F3A7}" }), h("span", { text: sc.tip })) : null
    ),
    h(
      "div",
      { class: "card" },
      h("h3", { text: `Reads: ${c.name}` }),
      h("p", { class: "sub", text: c.keyNote }),
      h(
        "ul",
        { class: "reads" },
        s.reads.map((r) => {
          const p = s.byId[r.id];
          return h("li", {}, h("span", { class: "n", vars: { "--c": readColor(r.n) }, text: String(r.n) }), h("span", {}, h("b", { text: p.label }), ` ${names[p.id] || ""}`));
        })
      )
    ),
  ];
}

const GRADE_TEXT = { B: "best", A: "fine", C: "covered", T: "trap" };

// The grade card: the same answer key the main game shows.
export function resultCard(s, entry) {
  const g = entry.grade;
  const color = g.total >= 150 ? "#22a862" : g.total >= 90 ? "#3b82f6" : g.total >= 30 ? "#c99a12" : "#d8443a";
  const p = g.parts;
  const ti = s.throwInfo;
  const part = (label, v) => h("div", { class: "part" }, h("b", { text: String(v) }), h("small", { text: label }));
  const pct = (v) => `${Math.round(v * 100)}%`;
  const best = g.best
    ? h("div", { class: "callout good" }, h("b", { text: g.best.simulated ? "The perfect 200: " : "The read: " }), g.best.simulated ? `${g.best.label} on the ${g.best.route.toLowerCase()}, ${g.best.type}, at ${g.best.t.toFixed(2)} s.` : `${g.best.label} on the ${g.best.route.toLowerCase()}.`)
    : null;
  const every = g.everyThrow
    ? h(
        "details",
        { class: "fold" },
        h("summary", { text: "Every throw: the odds for each receiver" }),
        h(
          "table",
          { class: "every" },
          h("thead", {}, h("tr", {}, ["", "Catch", "1st", "Pick", "When", ""].map((t) => h("th", { text: t })))),
          h(
            "tbody",
            {},
            g.everyThrow.map((r) =>
              h("tr", {}, h("td", {}, h("b", { text: r.label }), " ", h("small", { text: r.route })), h("td", { text: pct(r.comp) }), h("td", { text: pct(r.conv) }), h("td", { text: pct(r.int) }), h("td", { text: `${r.idealT.toFixed(1)}s` }), h("td", {}, h("span", { class: `grade g-${r.grade}`, text: GRADE_TEXT[r.grade] }), ti && ti.targetId === r.id ? " \u{1F3C8}" : ""))
            )
          )
        )
      )
    : null;
  return h(
    "div",
    { class: "card" },
    h("span", { class: "tag", vars: { "--c": color }, text: g.label || "Result" }),
    h("div", { class: "result-score" }, h("b", { text: String(g.total) }), h("span", { class: "muted", text: "/ 200" })),
    h("p", { text: g.notes[0] || "" }),
    h("div", { class: "parts" }, part("Outcome", p.outcome), part("Decision", p.decision), part("Timing", p.timing), part("Placement", p.placement)),
    g.timeToThrow ? h("p", { class: "sub" }, "Time to throw ", h("b", { text: `${g.timeToThrow.toFixed(2)} s` })) : null,
    g.notes.length > 1 ? h("ul", { class: "notes" }, g.notes.slice(1, 4).map((n) => h("li", { text: n }))) : null,
    h("div", { class: "callout" }, h("b", { text: `${g.coverage}. ` }), g.disguised ? `They showed ${shellLabel(g.shown).toLowerCase()} and rotated. ` : "", g.coverageBlurb),
    best,
    every
  );
}
