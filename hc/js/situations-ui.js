import { h, kbd, clear } from "../../qb/js/ui/dom.js";
import { downLabel } from "../../qb/js/sim/field.js";
import { SITUATIONS, clockText, spotText, prefersTwoPt } from "./situations.js";

// HC1 Situations UI: picker modal, briefing card, Try choice, Kickoff/Onside
// decision, between-possessions recap, final-whistle summary, and dual-timeout
// broadcast scorebug. Styled by hc/situations.css in both Classic 2D and 3D Gameday.

const CAT_LABELS = [
  ["all", "All (30)"],
  ["two-minute", "Two-Minute (10)"],
  ["run-out", "Run Out (10)"],
  ["comeback", "Comebacks (10)"],
];

export const NEED_LABEL = {
  td: "Need TD",
  fg: "Need FG",
  "td+2": "Need TD + 2",
  "run-out": "Run out clock",
  "two-scores": "Two scores",
};

const OVER_LABEL = {
  downs: "Downs",
  td: "Touchdown",
  fg: "FG Good",
  fgMiss: "FG Missed",
  punt: "Punted",
  int: "Int",
  fumble: "Fumble",
  safety: "Safety",
};

const pct = (v) => `${Math.round(v * 100)}%`;

function timeoutDots(count) {
  const n = Math.max(0, Math.min(3, count ?? 0));
  return h(
    "span",
    { class: "hc-to-pips", "aria-label": `${n} timeouts left` },
    ...[0, 1, 2].map((i) => h("i", { class: i < n ? "on" : "" }))
  );
}

// Broadcast scorebug for HC1 Situations: authentic offense & defense colors,
// both sides' timeout pips, ceiled clockText (>= 0:01 while live), and clean
// down/spot labels (never "5th" or "Touchdown · OPP 1").
export function renderSituationBug(el, hcSit) {
  clear(el);
  const sit = hcSit.situation;
  const s = hcSit.sitGame.series;
  const theme = hcSit.theme;
  const us = s ? s.us : hcSit.sitGame.us;
  const them = s ? s.them : hcSit.sitGame.them;
  const offTO = s ? s.timeouts : hcSit.sitGame.timeouts;
  const defTO = s ? s.oppTimeouts : hcSit.sitGame.oppTimeouts;
  const quarter = s ? s.quarter : hcSit.sitGame.quarter;
  const clock = s ? s.clock : hcSit.sitGame.clock;
  const running = s ? !!s.running : false;

  const chip = (team, abbr, score, tos, cls) =>
    h(
      "span",
      { class: `team ${cls} hc-sit-team`, vars: { "--tc": team.primary, "--ts": team.secondary } },
      h("b", { text: abbr }),
      h("i", { text: String(score) }),
      timeoutDots(tos)
    );

  const usHome = !theme.road;
  const awayChip = usHome
    ? chip(theme.away, sit.defense, them, defTO, "away")
    : chip(theme.away, sit.offense, us, offTO, "away");
  const homeChip = usHome
    ? chip(theme.home, sit.offense, us, offTO, "home")
    : chip(theme.home, sit.defense, them, defTO, "home");

  el.append(awayChip, homeChip);
  el.append(h("span", { class: "qtr", text: `Q${quarter} ${clockText(clock)}` }));

  let dd = null;
  let spot = null;
  if (hcSit.pendingTwoPt) {
    dd = "2-Pt Try";
    spot = "OPP 2";
  } else if (s && s.pendingTry) {
    dd = "TD · Try";
    spot = "OPP 2";
  } else if (s && s.over) {
    dd = s.over.kind === "clock" ? (s.quarter === 2 ? "Halftime" : "Final") : OVER_LABEL[s.over.kind] || "Drive over";
    spot = s.over.kind === "td" || s.over.kind === "safety" || s.over.kind === "clock" ? null : spotText(s.los);
  } else if (s) {
    dd = `${downLabel(s.down)} & ${s.los + s.togo >= 100 ? "Goal" : Math.max(1, Math.round(s.togo))}`;
    spot = spotText(s.los);
  } else {
    dd = quarter === 2 ? "Halftime" : "Final";
  }
  if (dd) el.append(h("span", { class: "dd", text: dd }));
  if (spot) el.append(h("span", { class: "soft", text: spot }));
  if (s && !s.over) {
    const statusText = hcSit.pendingTwoPt || s.pendingTry ? "Untimed" : running ? "Clock running" : "Clock stopped";
    el.append(h("span", { class: running && !hcSit.pendingTwoPt && !s.pendingTry ? "run" : "soft", text: statusText }));
  }
}

// 30-situation picker modal with category filter tabs.
export function situationPickerCard({ currentId = null, onPick, onBack, backLabel = "Back" }) {
  let activeCat = "all";
  const grid = h("div", { class: "hc-sit-grid" });
  const tabs = h("div", { class: "hc-sit-tabs", role: "tablist", "aria-label": "Situation category" });

  function renderCards() {
    const list = activeCat === "all" ? SITUATIONS : SITUATIONS.filter((s) => s.category === activeCat);
    clear(grid).append(
      ...list.map((sit) => {
        const st = sit.start;
        const dd = `${downLabel(st.down)} & ${st.los + st.togo >= 100 ? "Goal" : st.togo}`;
        const pips = "●".repeat(sit.difficulty) + "○".repeat(Math.max(0, 5 - sit.difficulty));
        return h(
          "button",
          { class: `hc-sit-card${currentId === sit.id ? " on" : ""}`, type: "button", "data-sit-id": sit.id, onclick: () => onPick(sit) },
          h(
            "div",
            { class: "hc-sit-card-top" },
            h("strong", { text: sit.title }),
            h("span", { class: `hc-sit-pill cat-${sit.category}`, text: NEED_LABEL[sit.need] || sit.need })
          ),
          h("div", { class: "hc-sit-card-game", text: `${sit.game}${sit.date ? ` · ${sit.date.slice(0, 4)}` : ""}` }),
          h(
            "div",
            { class: "hc-sit-card-meta" },
            h("span", { text: `${sit.offense} ${st.us}–${st.them} ${sit.defense}` }),
            h("span", { text: `Q${st.quarter} ${clockText(st.clock)}` }),
            h("span", { text: `TO ${st.timeouts}–${st.oppTimeouts}` }),
            h("span", { text: `${dd} · ${spotText(st.los)}` }),
            h("span", { class: "hc-sit-pips", "aria-label": `Difficulty ${sit.difficulty} of 5`, text: pips })
          ),
          h("small", { text: sit.brief })
        );
      })
    );
  }

  function renderTabs() {
    clear(tabs).append(
      ...CAT_LABELS.map(([id, label]) =>
        h("button", {
          class: `hc-sit-tab${activeCat === id ? " on" : ""}`,
          type: "button",
          role: "tab",
          "data-cat": id,
          "aria-selected": String(activeCat === id),
          text: label,
          onclick: () => {
            activeCat = id;
            renderTabs();
            renderCards();
          },
        })
      )
    );
  }

  renderTabs();
  renderCards();

  return h(
    "div",
    { class: "modal hc hc-sit-modal" },
    h("p", { class: "hc-kicker", text: "HC1 · Real NFL Situations" }),
    h("h1", { text: "Pick a situation" }),
    h("p", { class: "lede", text: "30 verified late-game spots (1999–2026) on the shared NFL clock rules. Call the sheet, manage timeouts, spikes, kneels, two-point tries, and onside kicks to the final whistle." }),
    tabs,
    grid,
    h("div", { class: "cta" }, h("button", { class: "btn", type: "button", onclick: onBack }, backLabel, kbd("Esc")))
  );
}

// Situation pre-game briefing modal before Possession 1.
export function situationIntroCard(hcSit, bookName, { onGo, onChalkboard, onPickAnother }) {
  const sit = hcSit.situation;
  const s = hcSit.sitGame.series;
  const dd = `${downLabel(s.down)} & ${s.los + s.togo >= 100 ? "Goal" : s.togo}`;
  return h(
    "div",
    { class: "modal hc hc-sit-brief" },
    h("p", { class: "hc-kicker", text: `${sit.game}${sit.date ? ` · ${sit.date.slice(0, 4)}` : ""} · ${bookName}` }),
    h("h1", { text: sit.title }),
    h("p", { class: "lede", text: sit.brief }),
    h(
      "ul",
      { class: "hc-list" },
      h("li", {}, "Score", h("span", { text: `${sit.offense} ${s.us}, ${sit.defense} ${s.them}` })),
      h("li", {}, "Clock & timeouts", h("span", { text: `Q${s.quarter} ${clockText(s.clock)} · TO ${sit.offense} ${s.timeouts}, ${sit.defense} ${s.oppTimeouts}` })),
      h("li", {}, "Ball on", h("span", { text: `${dd} at ${spotText(s.los)}` })),
      h("li", {}, "Goal", h("span", { text: NEED_LABEL[sit.need] || sit.need }))
    ),
    h(
      "div",
      { class: "cta" },
      h("button", { class: "btn primary", type: "button", onclick: onGo }, "Open the play sheet", kbd("Enter")),
      onChalkboard ? h("button", { class: "btn", type: "button", onclick: onChalkboard }, "Chalkboard (no clock)", kbd("D")) : null,
      h("button", { class: "btn", type: "button", onclick: onPickAnother }, "Pick another")
    )
  );
}

// Coach's Try decision modal immediately after a Touchdown (when tryChoice is active).
export function tryChoiceCard(hcSit, { onPat, onTwo }) {
  const sit = hcSit.situation;
  const s = hcSit.sitGame.series;
  const goTwo = prefersTwoPt(hcSit);
  const diff = s.us - s.them;
  const marginText = diff === 0 ? "Tied" : diff > 0 ? `Up ${diff}` : `Down ${-diff}`;
  return h(
    "div",
    { class: "modal hc hc-sit-choice" },
    h("p", { class: "hc-kicker", text: `Touchdown · ${sit.offense} ${s.us}–${s.them} ${sit.defense}` }),
    h("h1", { text: "Point after — your call" }),
    h("p", { class: "lede", text: `${marginText} with Q${s.quarter} ${clockText(s.clock)} left (TO: ${sit.offense} ${s.timeouts}, ${sit.defense} ${s.oppTimeouts}). Untimed Try from the 2.` }),
    h(
      "div",
      { class: "cta" },
      h("button", { class: `btn${!goTwo ? " primary" : ""}`, type: "button", "data-try": "pat", onclick: onPat }, "Kick PAT (+1 · 94%)", kbd("1")),
      h("button", { class: `btn${goTwo ? " primary" : ""}`, type: "button", "data-try": "two", onclick: onTwo }, "Go for 2 (call the play)", kbd("2"))
    )
  );
}

// Coach's Kickoff vs Declared Onside Kick decision modal after TD or FG (2026 Rule 6-1-6).
export function kickoffChoiceCard(hcSit, headlineNote, { onKickoff, onOnside }) {
  const sit = hcSit.situation;
  const s = hcSit.sitGame.series;
  const trailing = s.us < s.them;
  const urgentOnside = trailing && (s.clock <= 135 || (s.clock <= 180 && s.timeouts === 0));
  return h(
    "div",
    { class: "modal hc hc-sit-choice" },
    h("p", { class: "hc-kicker", text: `${sit.offense} ${s.us}–${s.them} ${sit.defense} · Q${s.quarter} ${clockText(s.clock)}` }),
    h("h1", { text: "Kickoff or onside kick?" }),
    h("p", { class: "lede", text: `${headlineNote} You have ${s.timeouts} ${s.timeouts === 1 ? "timeout" : "timeouts"} left on defense (${sit.defense} has ${s.oppTimeouts}).` }),
    h(
      "div",
      { class: "cta" },
      h("button", { class: `btn${!urgentOnside ? " primary" : ""}`, type: "button", "data-ko": "deep", onclick: onKickoff }, "Kick deep", kbd("Enter")),
      h("button", { class: `btn${urgentOnside ? " primary" : ""}`, type: "button", "data-ko": "onside", onclick: onOnside }, "Declare onside kick (7.5%)", kbd("O"))
    )
  );
}

// Format an opponent drive note so defensive timeouts burned on TD/FG drives
// are always visible and walk-off missed FGs at 0:00 don't say "you take over".
function formatDriveNote(d, endQuarter) {
  let desc = d.note || (d.over && (d.over.note || d.over.kind)) || d.outcome || "Drive";
  if (d.side === "them") {
    if (d.ourTimeoutsUsed > 0 && !/of your timeouts? used/i.test(desc)) {
      const toStr = ` (${d.ourTimeoutsUsed} of your timeouts used)`;
      desc = desc.endsWith(".") ? `${desc.slice(0, -1)}${toStr}.` : `${desc}${toStr}`;
    }
    if (d.endClock <= 0 && d.endQuarter >= endQuarter) {
      desc = desc.replace(/;\s*you take over at [A-Z0-9 ]+\.$/, " as time expired.");
    }
  }
  return desc;
}

// Between-possessions recap modal (opponent drive or recovered onside kick).
export function betweenPossessionsCard(hcSit, recap, { onGo, onChalkboard }) {
  const sit = hcSit.situation;
  const sg = hcSit.sitGame;
  const s = sg.series;
  const recovered = recap.kind === "onsideRecovered";
  const lines = [];
  if (recap.prevOver && recap.prevOver.note && !recovered) {
    const pts = recap.prevOver.kind === "safety" ? ` (+${Math.abs(recap.prevOver.points || 2)} pts to ${sit.defense})` : "";
    lines.push(`Previous possession: ${recap.prevOver.note}${pts}`);
  }
  if (recap.halftime) lines.push("Halftime — timeouts reset to 3 each for the second half.");
  if (recap.kickoff) lines.push(recap.kickoff.note);
  if (recap.opponentDrive) lines.push(formatDriveNote(recap.opponentDrive, sg.endQuarter));

  return h(
    "div",
    { class: "modal hc hc-sit-recap-modal" },
    h("p", { class: "hc-kicker", text: `Possession ${sg.possession} · ${sit.title}` }),
    h("h1", { text: recovered ? "Onside kick recovered!" : "Your ball" }),
    h("div", { class: "hc-score" }, String(sg.us), h("small", { text: sit.offense }), String(sg.them), h("small", { text: sit.defense })),
    h("ul", { class: "hc-sit-recap-lines" }, ...lines.map((t) => h("li", { text: t }))),
    h(
      "ul",
      { class: "hc-list" },
      h("li", {}, "Clock & timeouts", h("span", { text: `Q${s.quarter} ${clockText(s.clock)} · TO ${sit.offense} ${s.timeouts}, ${sit.defense} ${s.oppTimeouts}` })),
      h("li", {}, "Ball on", h("span", { text: `1st & ${s.los + s.togo >= 100 ? "Goal" : s.togo} at ${spotText(s.los)}` }))
    ),
    h(
      "div",
      { class: "cta" },
      h("button", { class: "btn primary", type: "button", onclick: onGo }, "Take the field", kbd("Enter")),
      onChalkboard ? h("button", { class: "btn", type: "button", onclick: onChalkboard }, "Chalkboard (no clock)", kbd("D")) : null
    )
  );
}

// Final-whistle summary modal judged against evaluateSituation + verified real-game archive.
export function situationEndCard(hcSit, verdict, stats, { onReplay, onPickAnother, onDaily, onBook }) {
  const sit = hcSit.situation;
  const drives = verdict.drives || [];
  return h(
    "div",
    { class: "modal hc hc-sit-end" },
    h("div", { class: "hc-sit-end-head" }, h("span", { class: `hc-sit-badge ${verdict.badgeClass}`, text: verdict.badgeText }), h("span", { class: "hc-sit-sub", text: `${sit.game}${sit.date ? ` · ${sit.date.slice(0, 4)}` : ""}` })),
    h("h1", { text: verdict.reason }),
    h("div", { class: "hc-score" }, String(verdict.us), h("small", { text: sit.offense }), String(verdict.them), h("small", { text: sit.defense })),
    sit.outcome
      ? h("div", { class: "hc-sit-real" }, h("b", { text: "In the real game" }), h("p", { text: sit.outcome }))
      : null,
    drives.length
      ? h(
          "ul",
          { class: "hc-list hc-sit-drives" },
          ...drives.map((d) => {
            const desc = formatDriveNote(d, hcSit.sitGame.endQuarter);
            const pts = d.points > 0 ? ` (+${d.points})` : d.points < 0 ? ` (${d.points})` : "";
            const ko = d.kickoff && d.kickoff.kind === "onside" ? ` — ${d.kickoff.note}` : "";
            return h("li", {}, h("b", { text: d.side === "us" ? sit.offense : sit.defense }), h("span", { text: `${desc}${pts}${ko}` }));
          }),
          h("li", {}, "Your calls", h("span", { text: `${stats.plays} ${stats.plays === 1 ? "play" : "plays"}, ${stats.runs} ${stats.runs === 1 ? "run" : "runs"}, ${pct(stats.success)} success, grades ${stats.grades || "–"}` }))
        )
      : null,
    h(
      "div",
      { class: "cta" },
      h("button", { class: "btn primary", type: "button", onclick: onReplay }, "Play it again", kbd("Enter")),
      h("button", { class: "btn", type: "button", onclick: onPickAnother }, "Another situation"),
      h("button", { class: "btn", type: "button", onclick: onDaily }, "Today's 4-drive game"),
      h("button", { class: "btn", type: "button", onclick: onBook }, "Change playbook")
    )
  );
}
