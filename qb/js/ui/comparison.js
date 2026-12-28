import { h } from "./dom.js";
import { lastName } from "../comparison/match.js";
import { NFL_CREDIT, NFL_SEASON, NFL_QBS, NFL_MIN_DROPBACKS } from "../comparison/nfl-qbs.js";
import { Z_LIMIT } from "../comparison/traits.js";

// The comparison's own stylesheet, added from here so the feature stays in
// its own files. It loads with the page, long before the summary screen.
const sheet = h("link", { rel: "stylesheet", href: new URL("../../comparison.css", import.meta.url).href });
document.head.append(sheet);

const count = (t, what) => (t.n ? `${fmt(t.sum)} of ${t.n}${what ? ` ${what}` : ""}` : "no chances yet");
const fmt = (v) => (Number.isInteger(v) ? String(v) : v.toFixed(1));
const avg = (slot) => (slot && slot.n ? slot.sum / slot.n : null);
const signed = (v) => `${v < 0 ? "−" : "+"}${Math.abs(v).toFixed(2)}`;

// Each trait in words: the player's side from his own snaps, the
// quarterback's side from the public stat it is matched against.
const SHOW = {
  depth: {
    you: (t, p) => (avg(p.facts.air) === null ? "no throws yet" : `${avg(p.facts.air).toFixed(1)} air yds`),
    youLong: (t, p) => (avg(p.facts.air) === null ? "no throws yet" : `your throws averaged ${avg(p.facts.air).toFixed(1)} air yards`),
    qb: (v) => `${v.toFixed(1)} air yds`,
    qbLong: (v) => `${v.toFixed(1)} air yards per attempt`,
  },
  tempo: {
    // Against the man's own best moment, the way the trait is measured.
    you: (t, p) => (avg(p.facts.off) === null ? "no dropbacks yet" : `${Math.abs(avg(p.facts.off)).toFixed(2)} s ${avg(p.facts.off) < 0 ? "early" : "late"}`),
    youLong: (t, p) => (avg(p.facts.off) === null ? "no dropbacks yet" : `the ball came out ${Math.abs(avg(p.facts.off)).toFixed(2)} seconds ${avg(p.facts.off) < 0 ? "before" : "after"} your man's best moment on average, ${avg(p.facts.time).toFixed(2)} seconds after the snap`),
    qb: (v) => `${v.toFixed(2)} s to throw`,
    qbLong: (v) => `${v.toFixed(2)} seconds to throw`,
  },
  sack: {
    you: (t) => count(t),
    youLong: (t) => (t.n ? `sacked on ${fmt(t.sum)} of ${t.n} dropbacks with the rush on you` : "no pressured dropbacks yet"),
    qb: (v) => `${v.toFixed(0)}%`,
    qbLong: (v) => `sacked on ${v.toFixed(1)}% of pressured dropbacks`,
  },
  checkdown: {
    you: (t) => count(t),
    youLong: (t) => (t.n ? `checked down on ${fmt(t.sum)} of ${t.n} throws with the back available` : "no throws with a checkdown available yet"),
    qb: (v) => `${v.toFixed(0)}%`,
    qbLong: (v) => `${v.toFixed(1)}% of throws were checkdowns`,
  },
  away: {
    you: (t) => count(t),
    youLong: (t) => (t.n ? `threw it away on ${fmt(t.sum)} of ${t.n} dropbacks` : "no dropbacks yet"),
    qb: (v) => `${v.toFixed(1)}%`,
    qbLong: (v) => `${v.toFixed(1)}% of throws were throwaways`,
  },
  risk: {
    you: (t) => count(t),
    youLong: (t) => (t.n ? `${fmt(t.sum)} of ${t.n} throws were picked, went to the trap or to a covered man` : "no throws yet"),
    qb: (v) => `${v.toFixed(1)}%`,
    qbLong: (v) => `${v.toFixed(1)}% of throws were intercepted or charted as interception-worthy`,
  },
  hot: {
    you: (t) => count(t),
    youLong: (t) => (t.n ? `the ball was out in time on ${fmt(t.sum)} of ${t.n} blitzes or free rushers` : "no blitz or free rusher yet"),
    qb: (v) => `${v.toFixed(0)}%`,
    qbLong: (v) => `${v.toFixed(1)}% of blitzed dropbacks ended with the ball out within 2.5 seconds`,
  },
  cadence: {
    you: (t) => count(t),
    youLong: (t) => (t.n ? `a hard count or dummy call on ${fmt(t.sum)} of ${t.n} snaps` : "no snaps with a count to vary yet"),
    qb: (v) => `${v.toFixed(2)} per 100`,
    qbLong: (v) => `${v.toFixed(2)} defensive offsides, neutral-zone infractions and encroachments drawn per 100 snaps`,
  },
  checks: {
    you: (t) => count(t),
    youLong: (t) => (t.n ? `a kill or an audible on ${fmt(t.sum)} of ${t.n} snaps` : "no snaps yet"),
  },
};

const lean = (z) => (z <= -1.2 ? "far less than most" : z <= -0.4 ? "less than most" : z < 0.4 ? "about average" : z < 1.2 ? "more than most" : "far more than most");
const place = (z) => `${Math.max(3, Math.min(97, 50 + (z / Z_LIMIT) * 47)).toFixed(1)}%`;

// One row: its label, the two marks, both values named, and the whole
// sentence for whoever opens it.
function row(cls, label, spoken, dots, mine, his, last) {
  const more = h("span", { class: "comp-more", text: spoken, hidden: true });
  const li = h(
    "li",
    { class: cls, title: spoken },
    h(
      "button",
      {
        class: "comp-open",
        type: "button",
        "aria-expanded": "false",
        onclick: (e) => {
          more.hidden = !more.hidden;
          e.currentTarget.setAttribute("aria-expanded", String(!more.hidden));
        },
      },
      h("span", { class: "comp-label", text: label }),
      h("span", { class: "comp-track", role: "img", "aria-label": spoken }, ...dots),
      h("span", { class: "comp-facts" }, h("b", {}, h("small", { text: "You " }), mine), h("span", {}, h("small", { text: `${last} ` }), his))
    ),
    more
  );
  return li;
}

function traitRow(t, profile, last) {
  const show = SHOW[t.key];
  const matched = t.qb !== null;
  const spoken = `${t.label}. You: ${t.n ? lean(t.you) : "no chances yet"} (${show.youLong(t, profile)}).${matched ? ` ${last}: ${lean(t.qb)} among NFL quarterbacks (${show.qbLong(t.stat)}, ${NFL_SEASON}).` : " No public NFL statistic to compare."}`;
  const you = h("i", { class: `comp-dot you${t.n ? "" : " none"}`, style: { left: place(t.you) } });
  const his = matched ? h("i", { class: "comp-dot qb", style: { left: place(t.qb) } }) : null;
  return row(`comp-row${matched ? "" : " solo"}`, t.label, spoken, [his, you], show.you(t, profile), matched ? show.qb(t.stat) : "n/a", last);
}

// How well he played, above the habits: right reads on time against the
// quarterback's expected points added per dropback.
function efficiencyRow(e, last) {
  const mine = e.n ? `${e.sum} of ${e.n}` : "no dropbacks yet";
  const spoken = `${e.label}. You: ${e.n ? `${e.sum} of ${e.n} dropbacks` : "no dropbacks to judge yet"}. ${last}: ${signed(e.stat)} expected points added per dropback in ${NFL_SEASON}${e.top ? ", among the most efficient in the league" : ""}.`;
  // Both on a 0-to-1 scale: his share of right reads, the quarterback's place in the efficiency ranking.
  const share = (v) => `${(3 + 94 * v).toFixed(1)}%`;
  const you = h("i", { class: `comp-dot you${e.n ? "" : " none"}`, style: { left: share(e.you ?? 0.5) } });
  return row("comp-row lead", e.label, spoken, [h("i", { class: "comp-dot qb", style: { left: share(e.qb) } }), you], mine, `${signed(e.stat)} EPA`, last);
}

function card(title, sub, result, profile, note) {
  if (!result) {
    return h("article", { class: "comp-card" }, h("p", { class: "comp-when", text: title }), h("p", { class: "comp-why", text: "No dropbacks to judge: nothing to compare yet." }));
  }
  const last = lastName(result.name);
  return h(
    "article",
    { class: "comp-card" },
    h("p", { class: "comp-when" }, title, sub ? h("span", { text: ` · ${sub}` }) : null),
    h("p", { class: "comp-name", text: result.name }),
    h("p", { class: "comp-why", text: result.why }),
    h("p", { class: "comp-key" }, h("span", {}, h("i", { class: "comp-dot you" }), "you"), h("span", {}, h("i", { class: "comp-dot qb" }), `${last}, ${NFL_SEASON}`), h("span", { class: "comp-scale", text: "less ← → more" })),
    h("ul", { class: "comp-rows" }, efficiencyRow(result.efficiency, last), result.traits.map((t) => traitRow(t, profile, last))),
    h("p", { class: "comp-next", text: `Also close: ${result.next.join(", ")}. Pick a row for what it counts.` }),
    note ? h("p", { class: "comp-note", text: note }) : null
  );
}

// The summary screen's comparison: today's five and the running profile.
export function comparisonSection(report) {
  const { today, running, dailies } = report;
  const cards = [card(report.when || "Today", "five snaps", today, report.todayProfile, report.replay ? "A replay: it isn't added to your profile." : null)];
  // Until the profile holds more than today's five, it would only repeat them.
  const separate = running && (dailies > 1 || !report.counted);
  if (separate) cards.push(card("Your profile", `${dailies} ${dailies === 1 ? "Daily" : "Dailies"}`, running, report.runningProfile));
  return h(
    "section",
    { class: "comp", "aria-label": "Quarterback comparison" },
    h("h2", { text: "Your quarterback comp" }),
    h("div", { class: `comp-grid${separate ? "" : " single"}` }, cards),
    separate ? null : h("p", { class: "comp-start", text: "Your profile starts with these five. Every Daily you finish adds to it, so the match sharpens as you play." }),
    h(
      "details",
      { class: "fold comp-how" },
      h("summary", { text: "How the comp works" }),
      h("p", {
        text: "Two things are compared: how well you played and how you play. How well is how often you threw the right read on time, set against where each quarterback ranks by efficiency (expected points added per dropback, EPA): every read right is the top of the league, none the bottom.",
      }),
      h("p", {
        text: "How you play is your habits, each scored on the choices the snap offered: how deep you threw against the routes you had, sacks only when the rush got there, checkdowns only when the back was out, hot throws only against a blitz or a free rusher. Time to throw is counted from your man's best moment (+ is later), and only what falls outside what the grade calls on time counts as quick or slow. The read the snap was built for, thrown on time, leans nowhere and is never a risky throw, however deep or late it is; any other throw is compared with the rest of the men you could have thrown to. So a playbook whose answers run deep or late doesn't tilt the match.",
      }),
      h("p", {
        text: "A habit is only named, and only leads the match, when it is clearly more than luck for the chances you had. Until then how well you played decides it: the cleaner the day, the more efficient the quarterback. Five snaps is a small sample; your profile adds every Daily you finish once and gets steadier.",
      }),
      h("p", { text: `Quarterbacks: the ${NFL_QBS.length} with ${NFL_MIN_DROPBACKS} or more dropbacks in the ${NFL_SEASON} regular season, by name and public on-field statistics only. Kills and audibles aren't charted publicly, so they're shown for you alone.` })
    ),
    h("p", { class: "comp-credit", text: NFL_CREDIT })
  );
}
