// The pause menu: one panel over the stopped game.
import { h, icon, key, button, over, chip, pips, grade, teamTag, stats, level, legend, scroller, diagram, wearVars } from "./kit.js";
import { spoken, press, soundButton, mainLink, scoreboard, playArt } from "./parts.js";
import { DIAGRAM, bookCard, situationCard, verdictOf, toneOf, downWords, plural, signed } from "./model.js";
import { cue } from "./bridge.js";
import { DIRS, move, focusOn } from "./nav.js";
import { tendenciesOf } from "./pickers.js";
import { dayCeiling, bandOf } from "../../../js/sim/grading.js";
import { gameGrade } from "../../../js/sim/game.js";
import { downLabel } from "../../../js/sim/field.js";
import { FORMATIONS } from "../../../js/sim/offense.js";
import { snapPlayName } from "../../../js/app/snap-flow.js";
import { playDiagram } from "../play-card.js";
import { momentEyebrow, momentLine } from "../daily-moment/menu.js";

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const one = (v) => v.toFixed(1);
const safe = (fn, or = null) => {
  try {
    return fn();
  } catch {
    return or;
  }
};

// ------------------------------------------------------------ facts

// The grade so far against the best these same snaps could have earned.
export function ceilingOf(game) {
  const snaps = (game && game.snaps) || [];
  if (!snaps.length || snaps.some((x) => !x || !x.grade)) return null;
  const { grade: got, best, perfect } = dayCeiling(snaps.map((x) => x.grade));
  if (num(got) === null || num(best) === null) return null;
  const top = Math.max(got, best);
  return { got, best: top, text: one(top), gap: one(top - got), perfect: !!perfect || top - got < 0.05 };
}

export const standing = (us, them) => (us === them ? "Tied" : us > them ? `Up ${us - them}` : `Down ${them - us}`);

const DRIVE = { td: "Touchdown", fg: "Field goal", punt: "Punt", downs: "Turnover on downs", int: "Interception", safety: "Safety", clock: "Clock ran out", expired: "Clock ran out", fumble: "Fumble lost", fgMiss: "Missed field goal" };

// Every drive so far, the one under way last.
export function drivesOf(sg) {
  if (!sg) return [];
  const row = (d, live = false) => {
    const kind = (d.over && d.over.kind) || d.outcome || (d.pendingTry ? "td" : "");
    const ours = d.side !== "them";
    const plays = Array.isArray(d.plays) ? d.plays.length : num(d.plays) || 0;
    const end = num(d.endLos) ?? num(d.los);
    const yards = num(d.yards) ?? (num(d.startLos) !== null && end !== null ? Math.round(end - d.startLos) : null);
    const pts = num(d.points) || (d.over && num(d.over.points)) || 0;
    return {
      ours,
      live,
      text: live ? "This drive" : DRIVE[kind] || "Drive over",
      extra: [plays ? plural(plays, "play") : "", yards !== null && plays ? `${signed(yards)} yds` : ""].filter(Boolean).join(" · "),
      points: pts > 0 ? `+${pts}` : pts < 0 ? String(pts) : "",
      tone: live || !pts ? "" : (pts > 0) === ours ? "good" : "bad",
    };
  };
  const out = (sg.drives || []).map((d) => row(d));
  const s = sg.series;
  if (s && !sg.over) {
    if (s.over || s.pendingTry) out.push(row({ ...s, side: "us" }));
    else if (out.length || (s.plays && s.plays.length)) out.push(row({ ...s, side: "us" }, true));
  }
  return out;
}

const KIND = { route: "route", check: "check", block: "block", stalk: "block", mesh: "run" };

// The play card's routes in the shape the menus draw plays in.
export function callMen(d) {
  const { half, ahead } = DIAGRAM;
  const xs = d.skills.flatMap((k) => [k.x, ...k.route.map((p) => p.x)]);
  const reach = Math.max(half, ...xs.map((x) => Math.abs(x - d.ballX)));
  const k = half / reach;
  const at = (p) => ({ x: (p.x - d.ballX) * k, y: Math.min(ahead, p.y - d.los) });
  const anyRead = d.skills.some((s) => s.readNum === 1);
  return [
    ...d.linemen.map((m) => ({ ...at(m), role: "line", kind: null, route: [], lead: false })),
    { ...at(d.qb), role: "qb", kind: null, route: [], lead: false },
    ...d.skills.map((s) => {
      const start = s.route[0] || s;
      return { ...at(start), role: "skill", kind: KIND[s.kind] || "route", route: s.route.map(at), lead: s.readNum === 1 || (!anyRead && s.kind === "mesh") };
    }),
  ];
}

// Where the game stands under the menu.
export function momentOf(app) {
  const s = app && app.state;
  if (!s) return "";
  if (app.sideline || app.sitSnap || (app.game && app.game.recap)) return "between";
  if (app.replay || app.loopReplay) return "replay";
  if (s.phase === "presnap") return "presnap";
  if (s.phase !== "dead") return "live";
  if (app.gradeWait && app.gradeWait.state === s) return "grading";
  // A run or a tackle still playing out: its result isn't counted yet.
  if (!app.lastEntry && (app.runFilm || (app.postPlay && !app.postPlay.settled))) return "live";
  return "dead";
}

// The call on the play card: the offense's side only.
export function callOf(app) {
  const s = app && app.state;
  const when = momentOf(app);
  if (!s || !s.concept || (when !== "presnap" && when !== "live")) return null;
  if (app.huddle && (app.recall || app.wristband)) return null;
  const name = safe(() => snapPlayName(s, app.scenario), "");
  if (!name) return null;
  const d = when === "presnap" ? safe(() => playDiagram(s, app.scenario)) : null;
  const tags = d ? d.tags : [s.killed ? "Kill" : "", s.audibled ? "Audible" : ""].filter(Boolean);
  const f = FORMATIONS[s.formation];
  return { name, formation: d ? d.formation : f ? `${f.name} ${s.dir > 0 ? "Right" : "Left"}` : "", tags, men: d ? safe(() => callMen(d)) : null, live: when === "live" };
}

const BACK = { presnap: "Back to the huddle", live: "Back to the play", replay: "Back to the replay", grading: "Back to the play", dead: "Back to the field", between: "Back to the game" };
export function backWords(app, g) {
  const when = momentOf(app);
  if (g.done && when !== "replay") return "Back to the game";
  if (when === "presnap" && !app.huddle) return g.kind === "daily" ? `Back to snap ${g.snap}` : "Back to the line";
  return BACK[when] || "Back to the game";
}

// The Daily snap's own score and clock, as the scoreboard shows them.
export function snapClock(sc, m) {
  if (!sc) return "";
  const q = /^Q([1-4])$/.exec(sc.quarter || "");
  const time = [q ? `${downLabel(+q[1])} qtr` : "", sc.clock || ""].filter(Boolean).join(" ");
  const score = m && num(sc.us) !== null && num(sc.them) !== null ? `${m.us.code} ${sc.us} – ${sc.them} ${m.them.code}` : "";
  return [time, score].filter(Boolean).join(" · ");
}

// ------------------------------------------------------------ pieces

const SKY = { wind: "wind", rain: "rain", snow: "snow" };
const eyebrow = (text) => h("h3", { class: "pz-eyebrow", text });
const tile = (cls, ...kids) => h("div", { class: `pz-tile ${cls}` }, ...kids);
const pct = (v) => `${Math.max(0, Math.min(100, v)).toFixed(1)}%`;

function conditions(m) {
  if (!m) return null;
  const sky = SKY[m.weather];
  return h(
    "p",
    { class: "pz-sky" },
    m.kickoff ? h("span", {}, icon(m.time === "day" ? "sun" : "moon"), m.kickoff) : null,
    m.sky ? h("span", {}, sky ? icon(sky) : null, m.sky) : null
  );
}

function matchupBanner(m) {
  const side = (t, who) =>
    h(
      "div",
      { class: "pz-side", "data-side": who, vars: wearVars(t) },
      h("b", { text: t.code }),
      h("span", { class: "pz-side-words" }, h("strong", { text: t.city }), h("small", { text: who === "us" ? `You · ${m.road ? "Away" : "Home"}` : m.road ? "Home" : "Away" }))
    );
  return h(
    "div",
    { class: "pz-match" },
    h("div", { class: "pz-match-sides", role: "img", "aria-label": `${m.us.city} ${m.joiner === "at" ? "at" : "versus"} ${m.them.city}` }, side(m.us, "us"), h("i", { text: m.joiner }), side(m.them, "them")),
    conditions(m)
  );
}

// The field from above, own goal on the left, with the line to gain.
function field(los, togo, us, them) {
  const gain = num(togo) !== null && los + togo < 100 ? los + togo : null;
  return h(
    "div",
    { class: "pz-field", "aria-hidden": "true", vars: { "--los": pct(los), "--gain": pct(gain ?? 100), "--a": us ? us.wash || us.color : "#3a4152", "--b": them ? them.wash || them.color : "#3a4152" } },
    h("span", { text: us ? us.code : "" }),
    h("div", { class: "pz-field-in" }, h("i"), gain === null ? null : h("em"), h("b")),
    h("span", { text: them ? them.code : "" })
  );
}

function callBlock(call) {
  if (!call) return null;
  return h(
    "div",
    { class: call.men ? "pz-call" : "pz-call pz-call-bare" },
    call.men ? h("div", { class: "pz-art" }, diagram(call.men)) : null,
    h("div", { class: "pz-call-words" }, eyebrow(call.live ? "Play under way" : "Play call"), h("b", { text: call.name }), call.formation ? h("small", { text: call.formation }) : null, call.tags.length ? h("span", { class: "pz-tags" }, call.tags.map((t) => chip(t))) : null)
  );
}

function snapTile({ label, down, ball, los, togo, us, them, clock = "", call, cls = "", moment = null }) {
  const spot = num(los) !== null;
  if (!spot && !call) return null;
  return tile(
    `pz-snap ${cls}`.trim(),
    spot ? h("div", { class: "pz-snap-head" }, h("div", {}, momentEyebrow(eyebrow(label), moment), h("p", { class: "pz-down" }, h("b", { text: down }), h("span", { text: ball }))), clock ? h("p", { class: "pz-clock" }, icon("clock"), h("span", { text: clock })) : null) : null,
    spot ? field(los, togo, us, them) : null,
    callBlock(call)
  );
}

const bookCache = new Map();
function bookOf(id, pool) {
  if (!id) return null;
  const k = `${pool}:${id}`;
  if (!bookCache.has(k)) bookCache.set(k, safe(() => bookCard(id, pool)));
  return bookCache.get(k);
}

function bookTile(id, pool) {
  const b = bookOf(id, pool);
  if (!b) return null;
  return h(
    "div",
    { class: "pz-tile pz-book", vars: wearVars(b.look) },
    h("div", { class: "pz-book-head" }, h("div", {}, eyebrow("Playbook"), h("b", { text: b.name }), h("small", { text: `${b.style} · ${plural(b.plays.length, "play")}` })), h("div", { class: "pz-art pz-book-art" }, playArt(id, 0, b.pool))),
    h("p", { class: "pz-say", text: b.say }),
    h("dl", { class: "pz-tends" }, tendenciesOf(b).map((t) => h("div", {}, h("dt", { text: t.label }), h("dd", { text: t.text }))))
  );
}

function ceilingMeter(c, done) {
  if (!c) return null;
  const words = c.perfect ? (done ? "The best possible grade today" : "As good as it gets so far") : `${c.gap} short of the best`;
  return h(
    "div",
    { class: "pz-ceil" },
    h("p", { class: "pz-ceil-top" }, h("span", { text: done ? "Best possible" : "Best possible so far" }), h("b", { text: c.text })),
    h("div", { class: "pz-meter", role: "img", "aria-label": `Day grade ${one(c.got)} of ${c.text} possible`, vars: { "--got": pct(c.got), "--best": pct(c.best) } }, h("i"), h("b"), h("em")),
    h("p", { class: "pz-ceil-say", text: words })
  );
}

function gradeFigure(text, band, tone, label) {
  return h("div", { class: "pz-grade", "data-tone": tone }, label ? h("small", { text: label }) : null, h("b", { text }), h("span", { text: band }));
}

function snapRows(list, { most = Infinity, open = 0, next = false, raw = [] } = {}) {
  const rows = list.slice(-most).map((x) => {
    const r = raw[x.n - 1] || {};
    const sc = r.scenario;
    const where = sc && !sc.isTwoPt && num(sc.down) !== null && num(sc.los) !== null && num(sc.togo) !== null ? downWords(sc.down, sc.togo, sc.los) : (r.told && typeof r.told.down === "string" && r.told.down) || "";
    const sub = [where, x.coverage ? `vs ${x.coverage}` : ""].filter(Boolean).join(" · ");
    return h(
      "li",
      { "data-tier": x.tier },
      h("span", { class: "pz-n", text: String(x.n) }),
      grade(x.grade, x.tier),
      h("span", { class: "pz-what" }, momentLine(r), h("b", { text: x.play }), sub ? h("small", { text: sub }) : null),
      h("span", { class: "pz-out" }, h("b", { text: x.outcome }), x.label ? h("small", { text: x.label }) : null)
    );
  });
  for (let i = 0; i < open; i++) {
    const now = next && i === 0;
    rows.push(h("li", { class: "pz-open", "data-next": now ? "" : null }, h("span", { class: "pz-n", text: String(list.length + i + 1) }), h("span", { class: "pz-slot" }), h("span", { class: "pz-what" }, h("b", { text: now ? (next === true ? "Up now" : next) : "To come" }))));
  }
  return h("ol", { class: "pz-list" }, rows);
}

// The five snaps side by side once the day is over.
function snapStrip(list, raw = []) {
  return h(
    "ol",
    { class: "pz-strip" },
    list.map((x) =>
      h(
        "li",
        { "data-tier": x.tier },
        h("span", { class: "pz-strip-top" }, h("span", { class: "pz-n", text: `Snap ${x.n}` }), grade(x.grade, x.tier)),
        h("span", { class: "pz-what" }, momentLine(raw[x.n - 1]), h("b", { text: x.play }), x.coverage ? h("small", { text: `vs ${x.coverage}` }) : null),
        h("span", { class: "pz-out" }, h("b", { text: x.outcome }), x.label ? h("small", { text: x.label }) : null)
      )
    )
  );
}

// The snap just played, while its replay runs.
function lastTile(x, open, total, raw = null) {
  return tile(
    "pz-snap pz-last",
    momentEyebrow(eyebrow(`Last snap · ${x.n} of ${total}`), raw),
    h("div", { class: "pz-last-top", "data-tier": x.tier }, grade(x.grade, x.tier), h("span", { class: "pz-out" }, h("b", { text: x.outcome }), x.label ? h("small", { text: x.label }) : null)),
    h("span", { class: "pz-what" }, h("b", { text: x.play }), x.coverage ? h("small", { text: `vs ${x.coverage}` }) : null),
    x.why ? h("p", { class: "pz-say", text: x.why }) : null,
    h("p", { class: "pz-left", text: `${plural(open, "snap")} to go` })
  );
}

// ------------------------------------------------------------ Daily

function dailyNow(g, x) {
  const m = g.match;
  const snap = (cls, label) => snapTile({ label, down: g.down, ball: g.ball, los: g.down ? g.los : null, togo: x.togo, us: m && m.us, them: m && m.them, clock: snapClock(x.scenario, m), call: x.call, cls, moment: x.scenario });
  const marks = pips(g.marks, spoken(g.marks));

  if (g.done) {
    return [
      h(
        "div",
        { class: "pz-final", "data-tone": g.tone },
        h("div", { class: "pz-final-words" }, h("div", { class: "pz-kicker" }, over(g.over, "qm-over-hot"), chip(x.kept ? "Replay" : "Final", "hot")), h("h2", { class: "qm-title", text: "All five played" }), x.kept ? h("p", { class: "pz-say", text: x.kept }) : null),
        h("div", { class: "pz-final-score" }, gradeFigure(g.grade ?? "–", g.band || "Not graded", g.tone, x.kept ? "Replay grade" : "Day grade"), ceilingMeter(x.ceil, true))
      ),
      stats(g.stats),
      h("div", { class: "pz-block" }, h("h3", { class: "qm-section", text: "Snap by snap" }), snapStrip(g.snaps, x.raw)),
    ];
  }

  if (!g.played) {
    const now = snap("", `Snap ${g.snap} of ${g.total}`);
    return [
      h("div", { class: "pz-head" }, h("div", { class: "pz-head-words" }, h("div", { class: "pz-kicker" }, over(g.over, "qm-over-hot"), x.kept ? chip("Replay") : null), h("h2", { class: "qm-title", text: g.title })), marks),
      m ? matchupBanner(m) : null,
      h("p", { class: "pz-ask" }, icon("trophy"), h("span", { text: x.kept ? `${x.kept} This run is for practice.` : "Five snaps, the same for everyone on your playbook today. Read the defense and earn a grade on every throw. Your first finished five is the day's result." })),
      h("div", { class: "pz-cols" }, now, bookTile(g.bookId, g.pool)),
    ];
  }

  const now = snap("", "This snap");
  const open = Math.max(0, g.total - g.played);
  const last = !now && x.counted && (x.when === "dead" || x.when === "replay");
  const side = now || (x.when === "grading" ? tile("pz-snap pz-wait", eyebrow("Grading"), h("p", { class: "pz-down" }, h("b", { text: "Grade on its way" })), h("p", { class: "pz-say", text: "Resume to see how this snap was graded." })) : last ? lastTile(g.snaps[g.snaps.length - 1], open, g.total, x.raw[g.snaps.length - 1]) : null);
  return [
    h(
      "div",
      { class: "pz-status", "data-tone": g.tone },
      h("div", { class: "pz-head-words" }, x.kept ? h("div", { class: "pz-kicker" }, over(g.over, "qm-over-hot"), chip("Replay")) : over(g.over, "qm-over-hot"), last ? h("h2", { class: "qm-title pz-title-next" }, h("span", { text: "Next: " }), `snap ${g.snap} of ${g.total}`) : h("h2", { class: "qm-title", text: `Snap ${g.snap} of ${g.total}` }), marks),
      h("div", { class: "pz-score" }, gradeFigure(g.grade ?? "–", g.grade === null ? "Not graded" : g.band, g.tone, x.kept ? "Replay grade" : "Day grade"), ceilingMeter(x.ceil, false))
    ),
    stats(g.stats),
    h("div", { class: side ? "pz-cols pz-cols-play" : "pz-cols" }, side, h("div", { class: "pz-block" }, h("h3", { class: "qm-section", text: "Snap by snap" }), snapRows(g.snaps, { raw: x.raw, open: side ? Math.min(open, Math.max(1, 4 - g.played)) : 0, next: last ? "Up next" : true }))),
  ];
}

// ------------------------------------------------------------ situations

function driveList(drives, g) {
  return h(
    "ol",
    { class: "pz-drives" },
    drives.slice(-3).map((d) =>
      h("li", { "data-live": d.live ? "" : null, "data-tone": d.tone || null }, teamTag(d.ours ? g.us : g.them), h("span", { class: "pz-what" }, h("b", { text: d.text }), d.extra ? h("small", { text: d.extra }) : null), d.points ? h("b", { class: "pz-pts", text: d.points }) : null)
    )
  );
}

function situationNow(g, x) {
  const title = h("h2", { class: g.title.length > 20 ? "qm-title qm-title-long" : "qm-title", text: g.title });
  const board = scoreboard(g.us, g.them, { ours: g.ours, theirs: g.theirs, mid: [h("b", { text: g.clock }), h("small", { text: g.period })] });
  const drives = x.drives;
  const past = drives.some((d) => !d.live);
  const fresh = !g.played && !past && !g.done;

  if (g.done) {
    const v = x.verdict;
    return [
      h("div", { class: "pz-final pz-final-sit", "data-tone": v.tone }, h("div", { class: "pz-final-words" }, over(g.over, "qm-over-hot"), h("h2", { class: "qm-title", text: v.text }), h("p", { class: "pz-say", text: [g.title, v.reason].filter(Boolean).join(" · ") })), x.sitGrade ? gradeFigure(x.sitGrade.text, x.sitGrade.band, x.sitGrade.tone, "Grade") : null),
      board,
      g.played ? stats(g.stats) : null,
      h("div", { class: "pz-cols" }, drives.length ? h("div", { class: "pz-block" }, h("h3", { class: "qm-section", text: drives.length > 3 ? "Last drives" : "Drives" }), driveList(drives, g)) : null, g.played ? h("div", { class: "pz-block" }, h("h3", { class: "qm-section", text: g.played > 3 ? "Last snaps" : "Snap by snap" }), snapRows(g.snaps, { most: 3 })) : null),
    ];
  }

  const card = x.card;
  const head = h("div", { class: "pz-head" }, h("div", { class: "pz-head-words" }, over(g.over, "qm-over-hot"), title), fresh && card && card.level ? level(card.difficulty, card.level) : null);
  const need = g.need ? h("div", { class: "pz-need" }, h("span", { text: "You need" }), h("b", { text: g.need }), h("em", { text: standing(g.us.points, g.them.points) })) : null;
  const here = x.spot;
  const now = snapTile({ label: here ? here.label : "", down: here && here.down, ball: here && here.ball, los: here ? here.los : null, togo: here && here.togo, us: g.us, them: g.them, call: x.call, cls: "pz-snap-wide" });
  const ended = !here && x.ended ? tile("pz-snap pz-wait", eyebrow(g.down ? "This snap" : "Drive over"), h("p", { class: "pz-down" }, h("b", { text: x.ended }))) : null;

  if (fresh) {
    return [head, board, need, card && card.brief ? h("p", { class: "pz-say pz-brief", text: card.brief }) : null, now, h("dl", { class: "pz-facts" }, [["Playbook", g.book], ["Timeouts", `You ${g.ours}, them ${g.theirs}`]].filter((f) => f[1]).map(([k, v]) => h("div", {}, h("dt", { text: k }), h("dd", { text: v }))))];
  }
  return [
    head,
    board,
    need,
    now || ended,
    g.played ? stats(g.stats) : null,
    h(
      "div",
      { class: "pz-cols" },
      drives.length ? h("div", { class: "pz-block" }, h("h3", { class: "qm-section", text: drives.length > 3 ? "Last drives" : drives.length > 1 ? "Drives" : "Drive" }), driveList(drives, g)) : null,
      g.played ? h("div", { class: "pz-block" }, h("h3", { class: "qm-section", text: g.played > 3 ? "Last snaps" : "Snap by snap" }), snapRows(g.snaps, { most: 3 })) : null
    ),
  ];
}

// Everything the menu adds to the summary, read from the live game.
export function extras(g, info) {
  const game = (info && info.game) || null;
  const app = (info && info.app) || null;
  const s = app && app.state;
  const x = { when: momentOf(app), call: g.done ? null : callOf(app), raw: (game && game.snaps) || [], togo: s ? num(s.togo) : null, scenario: app && app.scenario, drives: [], counted: !!(app && app.lastEntry) };
  if (g.kind !== "situation") {
    x.ceil = game ? safe(() => ceilingOf(game)) : null;
    const day = game && game.options && game.options.dateKey;
    const saved = (game && game.kept) || (!g.done && info && info.prefs && info.prefs.daily && info.prefs.daily[day || info.dateKey]);
    if (saved && (saved.done || (game && game.kept))) x.kept = num(saved.grade) === null ? "Today's result is already in." : `Today's result stays ${one(saved.grade)}.`;
    return x;
  }
  const sit = game && game.situation;
  const sg = (game && game.sitGame) || {};
  const ser = sg.series;
  x.card = sit ? safe(() => situationCard(sit.id)) : null;
  x.drives = safe(() => drivesOf(sg), []);
  const trying = !!(game && game.pendingTwoPt) || !!(ser && ser.pendingTry);
  if (trying && !game.pendingTwoPt) x.call = null;
  if (num(g.los) !== null) {
    const here = x.when === "presnap" || x.when === "live" || x.when === "grading";
    x.spot = { label: trying ? "After the touchdown" : here ? "This snap" : "Next snap", down: g.down, ball: g.ball || "", los: g.los, togo: ser && !trying ? num(ser.togo) : null };
  } else if (g.down) x.ended = g.down;
  else if (ser && ser.over) x.ended = DRIVE[ser.over.kind] || "Drive over";
  if (g.done) {
    x.verdict = { ...(sg.over && sit ? verdictOf(sit, sg.over) : { tone: "even", text: "Final whistle" }), reason: (sg.over && sg.over.reason) || "" };
    const v = game ? safe(() => gameGrade(game)) : null;
    x.sitGrade = num(v) === null ? null : { text: one(v), band: bandOf(v), tone: toneOf(v) };
  }
  return x;
}

// ------------------------------------------------------------ screen

export function pauseScreen(ctx) {
  const g = ctx.game;
  const sit = g.kind === "situation";
  const done = !!g.done;
  const x = safe(() => extras(g, ctx.info), { drives: [], raw: [], verdict: { tone: "even", text: "Final whistle", reason: "" } });
  const sound = soundButton(ctx.sound);
  const back = ctx.lead ? "" : backWords(ctx.info && ctx.info.app, g);
  const lead = button(
    { kind: "primary", cls: "tv-lead qm-btn-lg pz-lead", nav: "resume", "data-start": "", glyph: "play", sound: "start", go: ctx.resume },
    h("span", { class: "pz-lead-words" }, h("span", { class: "qm-btn-label", text: ctx.lead ? ctx.lead.act : "Resume" }), back ? h("small", { text: back }) : null),
    ctx.lead ? null : key("Esc")
  );
  const row = (nav, glyph, label, note, go, props = {}) => press(nav, "qm-row pz-act", go, props, icon(glyph), h("span", { class: "pz-act-words" }, h("span", { class: "qm-row-label", text: label }), note ? h("small", { text: note }) : null));
  const tool = (nav, glyph, label, go) => press(nav, "qm-row pz-tool", go, {}, icon(glyph), h("span", { class: "qm-row-label", text: label }));

  const acts = h(
    "div",
    { class: "pz-acts", role: "group", "aria-label": "Game" },
    done ? row("result", "trophy", sit ? "Final whistle" : "See your day", "Full breakdown", ctx.result, { "data-lead": "" }) : row("restart", "restart", "Restart", sit ? "From the start" : "From snap 1", ctx.restart),
    sit ? row("daily", "trophy", "Today's five", ctx.dailyNote || "The Daily", ctx.daily) : null,
    row("situations", "flag", "Situations", sit ? "Pick another" : `${ctx.count} finishes`, () => ctx.open("situations")),
    row("playbook", "book", "Playbook", g.book, () => ctx.open("playbook"))
  );
  const tools = h(
    "div",
    { class: "pz-tools", role: "group", "aria-label": "Options", "data-nav-list": "x" },
    tool("settings", "sliders", "Settings", () => ctx.open("settings")),
    tool("controls", "pad", "Controls", () => ctx.open("controls")),
    ctx.guide && !done ? tool("guide", "help", ctx.guide.label, ctx.guide.go) : null
  );
  const quit = row("quit", "quit", "Quit to menu", g.kept ? "Progress saved" : "", ctx.quit, { "data-quiet": "" });
  const list = h("nav", { class: "qm-rows", "aria-label": "Pause menu" }, lead, ctx.lead ? h("p", { class: "qm-rows-note", text: ctx.lead.say }) : null, acts, tools, h("div", { class: "pz-exit" }, quit));

  const body = sit ? situationNow(g, x) : dailyNow(g, x);
  const now = scroller("qm-now", h("div", { class: "qm-now-in" }, body));
  const stage = done ? "done" : g.played || x.drives.some((d) => !d.live) ? "play" : "start";
  // Only a press that began on the backdrop resumes, and not the second half of the double click that opened this.
  let fromBackdrop = false;
  const el = h(
    "section",
    { class: "qm-screen qm-pause", "aria-label": "Paused", "data-game": g.kind, "data-pz": stage, onpointerdown: (ev) => (fromBackdrop = ev.target === el), onclick: (ev) => ev.target === el && fromBackdrop && ev.detail < 2 && ctx.back() },
    h(
      "div",
      { class: "qm-pause-card" },
      h(
        "header",
        { class: "qm-pause-top" },
        h("h1", {}, icon("pause"), h("span", { text: "Paused" })),
        g.match && !sit && stage !== "start" ? h("span", { class: "qm-pause-match" }, teamTag(g.match.us), h("i", { text: g.match.joiner }), teamTag(g.match.them)) : null,
        h("div", { class: "qm-top-side" }, sound.el, mainLink(ctx))
      ),
      h("div", { class: "qm-pause-body" }, list, now)
    ),
    h("footer", { class: "qm-foot" }, legend([["✥", "Move"], ["Enter", "Select"], ["Esc", "Resume"], ["?", "Controls"]]))
  );

  // Up and down walk the column, the row of options counting as one stop.
  // Laid out as a grid, the arrows go by where the buttons are.
  const keys = (ev, code, focus) => {
    if (code === "PageDown" || code === "PageUp") {
      ev.preventDefault();
      now.scrollBy({ top: (code === "PageDown" ? 1 : -1) * now.clientHeight * 0.85 });
      return true;
    }
    const dir = DIRS[code];
    if (!dir || !focus || !list.contains(focus)) return false;
    let to;
    if (dir === "left" || dir === "right" || getComputedStyle(acts).display === "grid") to = move(list, dir, focus);
    else {
      const stops = [lead, ...acts.children, tools.firstElementChild, quit];
      const i = tools.contains(focus) ? stops.length - 2 : stops.indexOf(focus);
      if (i < 0) return false;
      to = stops[i + (dir === "down" ? 1 : -1)];
    }
    // Only up leads out of the column, to the header.
    if (!to && dir === "up") return false;
    ev.preventDefault();
    if (to && to !== focus) {
      focusOn(to);
      cue("move");
    }
    return true;
  };
  return { id: "pause", el, still: true, guard: 150, first: () => lead, go: ctx.resume, back: ctx.back, keys, shown: sound.sync, gone: sound.off };
}
