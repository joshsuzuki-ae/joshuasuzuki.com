import { h, kbd } from "./dom.js";
import { clockText, spotText, playDuration } from "../sim/series.js";
import { downLabel } from "../sim/field.js";
import { gameGrade } from "../sim/game.js";
import { passerRating, bandOf, playText, tierOf } from "../sim/grading.js";
import { teamByCode } from "../render/teams.js";

const NEED_LABEL = {
  td: "Need TD",
  fg: "Need FG",
  "td+2": "Need TD + 2",
  "run-out": "Run out clock",
  "two-scores": "Two scores",
};

// What the drive needs now, from the live score and clock.
export function situationNeed(sit, s) {
  if (!s) return NEED_LABEL[sit.need] || sit.need;
  const goal = sit.goal || {};
  if (goal.kind === "score_half") {
    const left = (goal.targetPoints || (sit.need === "fg" ? 3 : 6)) - (s.us - sit.start.us);
    if (left <= 0) return "Target met";
    return left <= 3 ? "Need FG" : "Need TD";
  }
  const margin = s.us - s.them;
  if (margin > 0) return s.quarter >= 4 && s.clock <= 300 ? "Run out clock" : "Hold the lead";
  const tieOk = goal.kind === "tie_or_win";
  if (margin === 0) return tieOk ? "Tied: any score" : "Need FG";
  const behind = -margin + (tieOk ? 0 : 1);
  if (behind <= 3) return "Need FG";
  if (behind <= 7) return "Need TD";
  if (behind === 8) return "Need TD + 2";
  if (behind <= 16) return "Two scores";
  return behind <= 24 ? "Three scores" : "Four scores";
}

function timeoutPips(count) {
  const n = Math.max(0, Math.min(3, count ?? 0));
  return h(
    "span",
    { class: "to-pips", "aria-label": `${n} timeouts left` },
    [0, 1, 2].map((i) => h("i", { class: i < n ? "on" : "" }))
  );
}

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

// Broadcast scorebug for Situations mode: real teams in their own colors (no
// logos), live score, timeout pips, ticking game clock (with running dot),
// down & distance, and spot.
export function situationScorebug(game, theme = null) {
  const sit = game.situation;
  const s = game.sitGame.series;
  if (!s) return [];
  const offTeam = (theme && (theme.road ? theme.away : theme.home)) || teamByCode(sit.offense);
  const defTeam = (theme && (theme.road ? theme.home : theme.away)) || teamByCode(sit.defense);
  const offChip = h(
    "span",
    { class: "team away sit-team", vars: { "--tc": offTeam ? offTeam.primary : "#1c3b73", "--ts": offTeam ? offTeam.secondary : "#4f9bff" } },
    h("b", { text: sit.offense }),
    h("i", { text: String(s.us) }),
    timeoutPips(s.timeouts)
  );
  const defChip = h(
    "span",
    { class: "team home sit-team", vars: { "--tc": defTeam ? defTeam.primary : "#36253b", "--ts": defTeam ? defTeam.secondary : "#c86d78" } },
    h("b", { text: sit.defense }),
    h("i", { text: String(s.them) }),
    timeoutPips(s.oppTimeouts)
  );
  const clk = h(
    "span",
    { class: `qtr clock-live${s.running ? " running" : ""}`, "data-sit-clock": "" },
    h("i", { class: "clock-dot", "aria-hidden": "true" }),
    `Q${s.quarter} ${clockText(s.clock)}`
  );
  let dd;
  let spot;
  if (game.pendingTwoPt) {
    dd = "2-Pt Try";
    spot = "OPP 2";
  } else if (s.pendingTry) {
    dd = "TD · Try";
    spot = "OPP 2";
  } else if (s.over) {
    dd = s.over.kind === "clock" ? (s.quarter === 2 ? "Halftime" : "Final") : OVER_LABEL[s.over.kind] || "Drive over";
    spot = s.over.kind === "td" || s.over.kind === "safety" ? null : spotText(s.los);
  } else {
    dd = `${downLabel(s.down)} & ${s.los + s.togo >= 100 ? "Goal" : Math.max(1, Math.round(s.togo))}`;
    spot = spotText(s.los);
  }
  return [offChip, defChip, clk, h("span", { class: "dd", text: dd }), spot ? h("span", { text: spot }) : null].filter(Boolean);
}

// Update the live ticking game clock text & dot in-place (60 Hz safe).
// `playT`: seconds into a live play, shown running off the clock until the series takes it at the whistle.
export function updateSituationClockHud(hudTl, game, panelEl = null, playT = null) {
  const s = game && game.sitGame && game.sitGame.series;
  if (!s) return;
  const live = playT !== null && !game.pendingTwoPt && !s.pendingTry && !s.over;
  const clock = live ? Math.max(0, s.clock - Math.min(playT, playDuration(playT))) : s.clock;
  const running = live || !!s.running;
  const el = hudTl && hudTl.querySelector("[data-sit-clock]");
  if (el) {
    el.classList.toggle("running", running);
    const textNode = el.lastChild;
    const next = `Q${s.quarter} ${clockText(clock)}`;
    if (textNode && textNode.nodeType === 3) {
      if (textNode.nodeValue !== next) textNode.nodeValue = next;
    } else {
      el.append(next);
    }
  }
  const sideEl = panelEl && panelEl.querySelector("[data-sit-side-clock]");
  if (sideEl) {
    const nextSide = `Q${s.quarter} ${clockText(clock)}${running ? " (running)" : " (stopped)"}`;
    if (sideEl.textContent !== nextSide) sideEl.textContent = nextSide;
  }
}

// Side-panel card for active Situation status, need, possession, and recap.
export function situationSideCard(game, { compact = false } = {}) {
  const sit = game.situation;
  const sg = game.sitGame;
  const s = sg.series;
  const grade = gameGrade(game);
  const stats = game.stats;
  const needText = situationNeed(sit, s);
  const metaRow = s
    ? h(
        "div",
        { class: "sit-meta-row" },
        h("span", { text: `${sit.offense} ${s.us}–${s.them} ${sit.defense}` }),
        h("span", { "data-sit-side-clock": "", text: `Q${s.quarter} ${clockText(s.clock)}${s.running ? " (running)" : " (stopped)"}` }),
        h("span", { text: `TO: ${s.timeouts} vs ${s.oppTimeouts}` }),
        h("span", { text: game.tempo ? "Hurry-up" : "Huddle" })
      )
    : null;

  if (compact && !game.recap && !game.specialResult) {
    return h(
      "div",
      { class: "card sit-panel sit-panel-compact" },
      h("div", { class: "sit-card-head" }, h("h3", { text: sit.title }), h("span", { class: `sit-pill sit-${sit.category}`, text: needText })),
      metaRow
    );
  }

  const parts = [
    h("div", { class: "sit-card-head" }, h("h3", { text: sit.title }), h("span", { class: `sit-pill sit-${sit.category}`, text: needText })),
    h("p", { class: "sub", text: `${sit.game}${sit.date ? ` · ${sit.date.slice(0, 4)}` : ""} · Possession ${sg.possession}` }),
    metaRow,
    h("p", { class: "sub", text: sit.brief }),
  ];

  if (game.specialResult) {
    const sp = game.specialResult;
    const head = sp.kind === "fg" ? (sp.good ? `${sp.dist}-yd Field Goal — GOOD!` : `${sp.dist}-yd Field Goal — Missed`) : "Punt";
    parts.push(h("div", { class: "sit-recap" }, h("strong", { text: head }), h("p", { text: sp.note })));
  }

  if (game.recap) {
    const rec = game.recap;
    const lines = [];
    if (rec.prevOver && rec.prevOver.note && rec.kind !== "onsideRecovered") {
      const pts = rec.prevOver.kind === "safety" ? ` (+${Math.abs(rec.prevOver.points || 2)} pts to ${sit.defense})` : "";
      lines.push(`Previous possession: ${rec.prevOver.note}${pts}`);
    }
    if (rec.halftime) lines.push("Halftime — timeouts reset to 3 each for the second half.");
    if (rec.kickoff) lines.push(rec.kickoff.note);
    if (rec.opponentDrive) lines.push(rec.opponentDrive.note);
    parts.push(
      h(
        "div",
        { class: "sit-recap" },
        h("strong", { text: rec.kind === "onsideRecovered" ? "Onside kick recovered!" : "Between possessions" }),
        ...lines.map((t) => h("p", { text: t }))
      )
    );
  }

  if (game.snaps.length) {
    const line = `${stats.comp}/${stats.att}, ${Math.round(stats.yds)} yds, ${stats.td} TD, ${stats.ints} INT · rating ${passerRating(stats).toFixed(1)}`;
    parts.push(
      h("div", { class: "sit-grade-foot" }, grade !== null ? h("span", {}, "QB Grade ", h("b", { text: grade.toFixed(1) }), ` · ${bandOf(grade)}`) : null, h("span", { class: "sub", text: line }))
    );
  }

  return h("div", { class: "card sit-panel" }, ...parts);
}

const btn = (label, keys, fn, cls = "", disabled = false, title = null) =>
  h("button", { class: `btn ${cls}`, type: "button", onclick: fn, disabled, title: title || undefined }, label, keys ? kbd(...keys) : null);

// Clock, special-teams, Try, and between-possessions dock tools for Situations.
export function situationClockTools(sitCtrl, { phase, tempoKey = "M" } = {}) {
  const info = sitCtrl.availableActions();
  if (!info) return null;
  if (info.recap) {
    return [btn("Take the field", ["Space"], () => sitCtrl.nextSnap(), "primary")];
  }
  if (info.pendingTry) {
    return [
      btn("Kick PAT (1 pt)", ["1"], () => sitCtrl.chooseTry("pat"), "primary"),
      btn("Go for 2 (live snap)", ["2"], () => sitCtrl.chooseTry("two")),
    ];
  }
  if (info.series && info.series.over) {
    if (info.canOnside) {
      // The highlighted choice is the one Space takes.
      return [
        btn("Kickoff", ["Space"], () => sitCtrl.advancePossessionStep({ onside: false }), "primary"),
        btn("Onside kick (7.5%)", ["O"], () => sitCtrl.advancePossessionStep({ onside: true })),
      ];
    }
    return [btn("Continue", ["Space"], () => sitCtrl.advancePossessionStep({ onside: false }), "primary")];
  }
  if (info.pendingTwoPt) return null;
  if (phase !== "presnap" && phase !== "dead") return null;

  const tools = [];
  const timeoutUrgent = phase === "dead" && info.nextRunoff && info.nextRunoff.expires;
  if (info.timeout) {
    tools.push(btn(`Timeout (${info.series.timeouts})`, ["O"], () => sitCtrl.callOffenseTimeout(), timeoutUrgent ? "primary" : ""));
  }
  if (info.spike) {
    const sp = info.spikeRunoff;
    const spLabel = sp
      ? sp.hitsTwoMin
        ? "Spike · 2MW"
        : sp.expires
          ? "Spike · expires"
          : `Spike · -${sp.seconds}s`
      : "Spike";
    tools.push(btn(spLabel, ["X"], () => sitCtrl.doSpike()));
  }
  if (info.kneelOffered) {
    tools.push(btn(info.canKneelOut ? "Kneel · ices it" : "Kneel", ["N"], () => sitCtrl.doKneel(), info.canKneelOut ? "on" : ""));
  }
  if (info.fg && info.fgInfo) {
    const fgBase = `${info.fgInfo.dist}-yd FG (${Math.round(info.fgInfo.p * 100)}%)`;
    const kr = info.kickRunoff;
    const fgLabel = kr
      ? kr.hitsTwoMin
        ? `${info.fgInfo.dist}-yd FG · 2MW`
        : kr.expires
          ? `${info.fgInfo.dist}-yd FG · expires`
          : `${fgBase} · -${kr.seconds}s`
      : fgBase;
    tools.push(
      btn(
        fgLabel,
        ["G"],
        () => sitCtrl.doFieldGoal(),
        "",
        false,
        "Send out the field-goal unit"
      )
    );
  }
  if (info.punt) {
    const kr = info.kickRunoff;
    const puntLabel = kr
      ? kr.hitsTwoMin
        ? "Punt · 2MW"
        : kr.expires
          ? "Punt · expires"
          : `Punt · -${kr.seconds}s`
      : "Punt";
    tools.push(
      btn(
        puntLabel,
        ["U"],
        () => sitCtrl.doPunt(),
        "ghost",
        false,
        "Send out the punt team"
      )
    );
  }
  tools.push(btn(info.tempo ? "Tempo: Hurry" : "Tempo: Huddle", tempoKey ? [tempoKey] : null, () => sitCtrl.toggleTempo(), "ghost"));
  return tools.length ? [h("div", { class: "tools sit-tools" }, tools)] : null;
}

// Final whistle summary modal: game verdict, QB read & clock grade, drive log,
// and verified real-game outcome (excludes all unconfirmed archive claims).
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
// "2013-01-12" as "Jan 12, 2013".
export function gameDate(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(iso || "");
  return m && MONTHS[Number(m[2]) - 1] ? `${MONTHS[Number(m[2]) - 1]} ${Number(m[3])}, ${m[1]}` : iso || "";
}

// "In the real game: Minnesota Vikings at Green Bay Packers, Week 2, Sep 16, 2018".
export function realGameHead(sit) {
  const what = String(sit.game || "").replace(/\s*\(([^()]+)\)\s*$/, ", $1");
  return `In the real game: ${[what, gameDate(sit.date)].filter(Boolean).join(", ")}`;
}

// `board`: QB1's scoreboard and drive timeline, added beside the classes both games style.
export function situationSummaryModal(game, { onReplay, onPickAnother, onDaily, onMenu, board = false }) {
  const sit = game.situation;
  const over = game.sitGame.over || { status: "loss", achieved: false, us: game.sitGame.us, them: game.sitGame.them, reason: "Final whistle.", drives: game.sitGame.drives || [] };
  const s = game.stats;
  const rating = passerRating(s);
  const grade = gameGrade(game);
  let badgeClass;
  let badgeText;
  if (over.achieved) {
    badgeClass = "good";
    badgeText = over.status === "tie" && sit.goal && sit.goal.kind === "tie_or_win" ? "Overtime Forced" : "Situation Cleared";
  } else if (sit.goal && sit.goal.kind === "score_half") {
    badgeClass = over.status === "tie" ? "warn" : "bad";
    badgeText = over.status === "tie" ? "Short of Target" : "Empty at Halftime";
  } else if (over.status === "tie") {
    badgeClass = "warn";
    badgeText = "Tied — Short of Win";
  } else {
    badgeClass = "bad";
    badgeText = "Short at the Whistle";
  }
  const gradeLine = grade !== null ? `QB Read & Clock Grade ${grade.toFixed(1)} (${bandOf(grade)}) · Passer rating ${rating.toFixed(1)}` : "No passing snaps graded.";

  const snapList = game.snaps.length
    ? h(
        "ol",
        { class: "notes" },
        game.snaps.map((x) =>
          h(
            "li",
            {},
            h("span", { class: `lt-grade g-${tierOf(x.grade.play)}`, text: playText(x.grade.play) }),
            " ",
            h("b", { text: x.grade.label || x.result.kind }),
            ` · ${x.playName || x.concept} vs ${x.coverage}`,
            x.grade.why ? h("small", { class: "sit-why", text: ` — ${x.grade.why}` }) : null
          )
        )
      )
    : null;

  const driveList = over.drives && over.drives.length
    ? h(
        "ul",
        { class: "sit-drives" },
        over.drives.map((d) => {
          const desc = d.note || (d.over && (d.over.note || d.over.kind)) || d.outcome || d.kind || "Drive";
          const pts = d.points > 0 ? ` (+${d.points})` : d.points < 0 ? ` (${d.points})` : "";
          const ko = d.kickoff && d.kickoff.kind === "onside" ? ` — ${d.kickoff.note}` : "";
          if (board) {
            const code = d.side === "us" ? sit.offense : sit.defense;
            const t = teamByCode(code);
            return h("li", { class: d.side === "us" ? "ours" : "theirs", vars: { "--tc": t ? t.primary : "#555" } }, h("b", { text: code }), h("span", { text: `${desc}${ko}` }), d.points ? h("em", { text: d.points > 0 ? `+${d.points}` : String(d.points) }) : null);
          }
          return h("li", {}, h("b", { text: d.side === "us" ? sit.offense : sit.defense }), ` · ${desc}${pts}${ko}`);
        })
      )
    : null;

  return h(
    "div",
    { class: "modal summary sit-summary" },
    h("div", { class: `sit-verdict ${badgeClass}`, text: badgeText }),
    board ? finalBoard(sit, over) : null,
    h("h1", { text: over.reason }),
    h("p", { class: "lede", text: board ? sit.title : `${sit.title} · ${sit.goal && sit.goal.kind === "score_half" ? "Halftime" : "Final"} ${sit.offense} ${over.us}–${over.them} ${sit.defense}` }),
    h("p", { class: "sub", text: grade === null ? gradeLine : `${gradeLine} (${s.comp}/${s.att}, ${Math.round(s.yds)} yds, ${s.td} TD, ${s.ints} INT).` }),
    sit.outcome
      ? h(
          "div",
          { class: "sit-real" },
          h("strong", { text: realGameHead(sit) }),
          h("p", { text: sit.outcome })
        )
      : null,
    driveList ? h("h2", { text: "Possessions" }) : null,
    driveList,
    snapList ? h("h2", { text: "QB Read & Clock Grades" }) : null,
    snapList,
    h(
      "div",
      { class: "cta" },
      btn("Play it again", null, onReplay, "primary"),
      btn("Another situation", null, onPickAnother),
      btn("Today's five", null, onDaily, "ghost"),
      btn("Menu", null, onMenu, "ghost")
    )
  );
}

function finalBoard(sit, over) {
  const side = (code, score) => {
    const t = teamByCode(code);
    return h("span", { class: "fb-team", vars: { "--tc": t ? t.primary : "#333", "--ts": t ? t.secondary : "#999" } }, h("b", { text: code }), h("i", { text: String(score) }));
  };
  const when = sit.goal && sit.goal.kind === "score_half" ? "Halftime" : "Final";
  return h("div", { class: "final-board", role: "img", "aria-label": `${when}: ${sit.offense} ${over.us}, ${sit.defense} ${over.them}` }, side(sit.offense, over.us), h("span", { class: "fb-when", text: when }), side(sit.defense, over.them));
}
