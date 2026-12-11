import { h, kbd, clear } from "../../qb/js/ui/dom.js";
import { PLAYBOOKS, PLAYBOOK_ORDER } from "../../qb/js/sim/playbooks.js";
import { clockText, downText, spotText } from "./drive.js";

// HC1's panels as plain DOM: the score bug, the play sheet, the scouting
// panel, the result card and the overlays. No state lives here.

const pct = (v) => `${Math.round(v * 100)}%`;
export const OPTION_KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "0", "-", "="];

export function renderBug(el, theme, drive, ours) {
  clear(el);
  const chip = (team, score, cls) => h("span", { class: `team ${cls}`, vars: { "--tc": team.primary, "--ts": team.secondary } }, h("b", { text: team.abbr }), h("i", { text: String(score) }));
  const usHome = !theme.road;
  const home = chip(theme.home, usHome ? drive.us : drive.them, "home");
  const away = chip(theme.away, usHome ? drive.them : drive.us, "away");
  el.append(away, home);
  el.append(h("span", { class: "qtr", text: `Q${drive.quarter} ${clockText(drive.clock)}` }));
  if (!drive.over) el.append(h("span", { class: "dd", text: downText(drive) }), h("span", { class: "soft", text: spotText(drive.los) }));
  el.append(h("span", { class: "to", title: "Timeouts" }, ...[0, 1, 2].map((i) => h("i", { class: i < drive.timeouts ? "" : "used" }))));
  if (ours) el.append(h("span", { class: drive.running ? "run" : "soft", text: drive.running ? "Clock running" : "Clock stopped" }));
}

function option(col, o, i, handlers) {
  return h(
    "button",
    { class: `hc-opt${o.on ? " on" : ""}${o.kind ? ` k-${o.kind}` : ""}`, type: "button", disabled: o.disabled, title: o.blurb || null, onclick: () => handlers.pick(col.id, o.id) },
    h("span", { class: "n", text: OPTION_KEYS[i] || "" }),
    o.kind ? h("span", { class: "dot" }) : null,
    h("span", { class: "t", text: o.text }),
    o.x ? h("span", { class: "x", text: o.x }) : null
  );
}

export function renderSheet(el, m, handlers) {
  clear(el);
  el.append(
    h(
      "div",
      { class: "hc-callbar" },
      h("div", { class: "hc-section" }, h("b", { text: m.section.title }), h("small", { text: m.section.blurb })),
      h("div", { class: "hc-call", "aria-label": "The call" }, ...m.tokens.map((t) => h("span", { class: `tok tok-${t.kind}`, text: t.text }))),
      h("button", { class: "hc-send", type: "button", onclick: handlers.send }, "Send it in", kbd("Enter"))
    ),
    h(
      "div",
      { class: "hc-quick" },
      ...m.quick.map((q) => h("button", { class: `hc-q k-${q.kind}${q.on ? " on" : ""}`, type: "button", onclick: () => handlers.quick(q.key) }, kbd(q.key), h("strong", { text: q.title }), h("small", { text: q.sub })))
    ),
    h(
      "div",
      { class: "hc-cols" },
      ...m.cols.map((col) =>
        h(
          "div",
          { class: `hc-col${col.focus ? " focus" : ""}`, onpointerdown: () => handlers.focus(col.id) },
          h("h4", {}, col.title, col.extra ? h("span", {}, col.extra.text, col.extra.key ? kbd(col.extra.key) : null) : null),
          h("div", { class: `hc-opts${col.two ? " two" : ""}` }, ...col.options.map((o, i) => option(col, o, i, handlers)))
        )
      )
    ),
    h(
      "div",
      { class: "hc-foot" },
      h(
        "div",
        { class: "hc-lineup", "aria-label": "Lineup" },
        ...m.lineup.map((s) =>
          h("button", { class: `hc-slot${s.sel ? " sel" : ""}${s.energy < 55 ? " tired" : ""}`, type: "button", title: `${s.name}: ${Math.round(s.energy)}% energy. Click to substitute.`, onclick: () => handlers.sub(s.label) }, s.label, h("span", { text: s.tag }), h("i", {}, h("b", { style: { width: `${Math.round(s.energy)}%` } })))
        )
      ),
      h("div", { class: "hc-hint", text: m.hint }),
      h(
        "div",
        { class: "hc-keys" },
        m.fourth ? h("button", { class: "hot", type: "button", onclick: handlers.punt }, "Punt", kbd("P")) : null,
        m.fourth ? h("button", { class: "hot", type: "button", onclick: handlers.kick, title: `${m.fourth.dist}-yard field goal` }, `Field goal ${m.fourth.dist} yd · ${pct(m.fourth.p)}`, kbd("K")) : null,
        m.canTimeout ? h("button", { type: "button", onclick: handlers.timeout }, "Timeout", kbd("O")) : null,
        h("button", { type: "button", onclick: handlers.tempo, title: m.tempo.blurb }, `Tempo: ${m.tempo.name}`, kbd("C")),
        h("button", { class: m.subs ? "hot" : "", type: "button", onclick: handlers.subs }, "Subs", kbd("S"))
      )
    )
  );
}

function tendencyRow(r) {
  return h("div", { class: "hc-row" }, h("span", { text: r.label }), h("div", { class: `track${r.n ? "" : " none"}` }, r.n ? h("i", { style: { width: pct(r.rate) } }) : null), h("em", { text: r.n ? `${r.runs}/${r.n}` : "–" }));
}

export function renderScout(el, m) {
  clear(el);
  el.append(
    h(
      "section",
      {},
      h("h3", { text: "Their answer" }),
      h("div", { class: "hc-answer" }, m.answer, h("small", { text: `to your ${m.personnel} personnel` })),
      h("div", { class: "hc-split", title: "What their coordinator expects from this look" }, h("span", { class: "r", text: `Run ${pct(m.pRun)}` }), h("div", { class: "track" }, h("i", { style: { width: pct(m.pRun) } })), h("span", { class: "p", text: `Pass ${pct(1 - m.pRun)}` })),
      h("p", { class: "hc-note", text: m.note })
    ),
    h(
      "section",
      {},
      h("h3", { text: "Your tendencies (run / plays)" }),
      h("div", { class: "hc-rows" }, ...[...m.scout.downs, ...m.scout.groups, ...m.scout.aligns].map(tendencyRow)),
      m.scout.repeats.length ? h("p", { class: "hc-note", text: `Repeats: ${m.scout.repeats.map((r) => `${r.name} ×${r.n}`).join(", ")}` }) : null
    ),
    m.seen.length ? h("section", {}, h("h3", { text: "What they've shown" }), h("ul", { class: "hc-seen" }, ...m.seen.map((s) => h("li", {}, h("b", { text: s.vs }), ` ${s.text}`)))) : ""
  );
}

export function renderResult(el, fb, info, onNext) {
  clear(el);
  const g = fb.grade;
  el.append(
    h(
      "div",
      { class: "hc-res-main" },
      h("div", { class: "hc-head" }, h("strong", { class: fb.headline.tone, text: fb.headline.text }), h("span", { text: info.next })),
      h("div", { class: "hc-verdict" }, h("span", { class: `hc-grade g-${fb.letter}`, title: "The call's grade against this defense", text: fb.letter }), h("span", { text: fb.verdict })),
      h("div", { class: "hc-odds", text: `The call against this look, replayed ${g.n} times: ${pct(g.success)} success, ${g.yards >= 0 ? "+" : ""}${g.yards.toFixed(1)} yards a play.` }),
      h("ul", { class: "hc-why" }, ...fb.reasons.map((r) => h("li", { class: r.tone, text: r.text })))
    ),
    h(
      "div",
      { class: "hc-res-side" },
      h("h3", { text: "What they were in" }),
      h("div", { class: "hc-def" }, `${fb.defense.personnel} · ${fb.defense.coverage}${fb.defense.rushers ? ` · ${fb.defense.rushers} rushed` : ""}`, h("small", { text: fb.defense.blurb })),
      ...fb.defense.why.slice(0, 2).map((w) => h("p", { class: "hc-note", text: w })),
      fb.defense.disguised ? h("p", { class: "hc-note", text: "They showed a different shell before the snap." }) : null,
      h("div", { class: "hc-next" }, h("span", { text: info.clock }), h("button", { class: "btn primary", type: "button", onclick: onNext }, info.button, kbd("Enter")))
    )
  );
}

// ---------------------------------------------------------------- overlays

export function pickCard(current, onPick) {
  const bar = (label, v) => h("div", { class: "pb-bar" }, h("span", { text: label }), h("i", {}, h("b", { style: { width: pct(v) } })), h("em", { text: pct(v) }));
  return h(
    "div",
    { class: "modal hc" },
    h("p", { class: "hc-kicker", text: "HC1" }),
    h("h1", { text: "Pick your playbook" }),
    h("p", { class: "lede", text: "You are the head coach. Each book has its own plays, formations and call language. You can change it from the menu." }),
    h(
      "div",
      { class: "pb-cards", role: "radiogroup", "aria-label": "Playbook" },
      ...PLAYBOOK_ORDER.map((id, i) => {
        const b = PLAYBOOKS[id];
        return h(
          "button",
          { class: `pb-card${current === id ? " on" : ""}`, type: "button", role: "radio", "aria-checked": String(current === id), vars: { "--pb1": b.colors.primary, "--pb2": b.colors.secondary }, onclick: () => onPick(id) },
          kbd(String(i + 1)),
          h("strong", { text: b.displayName }),
          h("small", { text: b.identity }),
          bar("Under center", b.tendencies.underCenter),
          bar("Play-action", b.tendencies.playAction),
          bar("Motion", b.tendencies.motion)
        );
      })
    )
  );
}

const KEY_ROWS = [
  [["Q", "W", "E", "R", "T"], "Drop in a full call from the sheet's section for this situation"],
  [["←", "→"], "Move between the six columns"],
  [["↑", "↓"], "Change the pick in a column (or press its number)"],
  [["F"], "Flip the formation's strength"],
  [["C"], "Clock tempo: huddle, hurry-up, or milk it"],
  [["S"], "Substitutions: arrows pick the slot and the man"],
  [["O"], "Timeout (when the clock is running)"],
  [["P", "K"], "Punt or kick a field goal on fourth down"],
  [["Enter"], "Send the call in; skip ahead once the play starts"],
  [["V"], "Broadcast or all-22 camera"],
];

export function helpCard(onClose) {
  return h(
    "div",
    { class: "modal hc" },
    h("p", { class: "hc-kicker", text: "How it works" }),
    h("h1", { text: "Call it from the sheet" }),
    h("p", { class: "lede", text: "Build the call left to right, the way it is spoken: personnel, formation, motion, protection, play, tag. The defense sends on its answer to your personnel before you finish. Your quarterback runs it; the card after the play says why it worked or didn't." }),
    h("dl", { class: "hc-keysheet" }, ...KEY_ROWS.flatMap(([keys, text]) => [h("dt", {}, kbd(...keys)), h("dd", { text })])),
    h("div", { class: "cta" }, h("button", { class: "btn primary", type: "button", onclick: onClose }, "Got it", kbd("Enter")))
  );
}

export function driveCard(game, sc, bookName, onGo) {
  return h(
    "div",
    { class: "modal hc" },
    h("p", { class: "hc-kicker", text: `Drive ${game.index + 1} of ${game.total} · ${bookName}` }),
    h("h1", { text: sc.name }),
    h("p", { class: "lede", text: sc.goal }),
    h("ul", { class: "hc-list" }, h("li", {}, "Score", h("span", { text: `You ${game.us}, them ${game.them}` })), h("li", {}, "Ball on", h("span", { text: `${spotText(sc.los)}, Q${sc.quarter} ${clockText(sc.clock)}, ${sc.timeouts} timeouts` }))),
    h("div", { class: "cta" }, h("button", { class: "btn primary", type: "button", onclick: onGo }, "Open the play sheet", kbd("Enter")))
  );
}

const ENDS = { td: "Touchdown", fg: "Field goal", fgMiss: "Missed field goal", punt: "Punt", downs: "Turnover on downs", int: "Interception", fumble: "Fumble", clock: "Out of time", safety: "Safety" };

export function driveEndCard(game, drive, answer, onGo) {
  const yards = Math.round(drive.los - drive.startLos);
  const used = drive.startClock - drive.clock;
  return h(
    "div",
    { class: "modal hc" },
    h("p", { class: "hc-kicker", text: drive.name }),
    h("h1", { text: ENDS[drive.over.kind] || "Drive over" }),
    h("p", { class: "lede", text: `${drive.over.note} ${drive.plays.length} ${drive.plays.length === 1 ? "play" : "plays"}, ${yards} yards${used > 0 ? `, ${clockText(used)} off the clock` : ""}.` }),
    h("div", { class: "hc-score" }, String(game.us), h("small", { text: "you" }), String(game.them), h("small", { text: "them" })),
    answer.theirs ? h("p", { class: "hc-note", text: answer.final ? `They drove for ${answer.theirs === 3 ? "a field goal" : "a touchdown"} with the time you left them.` : `They answered with ${answer.theirs === 3 ? "a field goal" : "a touchdown"}.` }) : answer.final ? null : h("p", { class: "hc-note", text: "Your defense got the ball back." }),
    h("div", { class: "cta" }, h("button", { class: "btn primary", type: "button", onclick: onGo }, game.over ? "Final" : "Next drive", kbd("Enter")))
  );
}

export function gameEndCard(game, stats, handlers) {
  const title = game.result === "win" ? "You win" : game.result === "loss" ? "You lose" : "It ends tied";
  return h(
    "div",
    { class: "modal hc" },
    h("p", { class: "hc-kicker", text: "Final" }),
    h("h1", { text: title }),
    h("div", { class: "hc-score" }, String(game.us), h("small", { text: "you" }), String(game.them), h("small", { text: "them" })),
    h(
      "ul",
      { class: "hc-list" },
      ...game.drives.map((d) => h("li", {}, d.name, h("span", { text: `${ENDS[d.over.kind] || d.over.kind} · ${d.plays.length} plays, ${Math.round(d.endLos - d.startLos)} yards` }))),
      h("li", {}, "Your calls", h("span", { text: `${stats.plays} plays, ${stats.runs} runs, ${pct(stats.success)} success, call grades ${stats.grades}` }))
    ),
    h("div", { class: "cta" }, h("button", { class: "btn primary", type: "button", onclick: handlers.again }, "Play another game", kbd("Enter")), h("button", { class: "btn", type: "button", onclick: handlers.book }, "Change playbook"))
  );
}

export function menuCard(bookName, handlers) {
  return h(
    "div",
    { class: "modal hc" },
    h("p", { class: "hc-kicker", text: bookName }),
    h("h1", { text: "Menu" }),
    h("div", { class: "cta" }, h("button", { class: "btn primary", type: "button", onclick: handlers.resume }, "Back to the game", kbd("Esc")), h("button", { class: "btn", type: "button", onclick: handlers.restart }, "Start the game over"), h("button", { class: "btn", type: "button", onclick: handlers.book }, "Change playbook"), h("button", { class: "btn", type: "button", onclick: handlers.help }, "How it works"))
  );
}
