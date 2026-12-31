// What the menus say, worked out from the game and what this browser kept.
// Nothing here touches the page, so tests read it under Node.
import { PLAYBOOKS, PLAYBOOK_ORDER, mechanicBlurb, formationWord } from "../../../js/sim/playbooks.js";
import { CONCEPTS, alignFormation, calledRoutes, fitPlayName } from "../../../js/sim/offense.js";
import { ROUTES, buildRoutePath } from "../../../js/sim/routes.js";
import { CENTER_X, downLabel } from "../../../js/sim/field.js";
import { clockText, clockRegime } from "../../../js/sim/series.js";
import { passerRating, bandOf, playText, dayCeiling, tierOf } from "../../../js/sim/grading.js";
import { dailyNumber, gameGrade } from "../../../js/sim/game.js";
import { dailyPlays, dailyPackage } from "../../../js/sim/daily-plays.js";
import { hasDailyPlan } from "../../../js/sim/daily-plan.js";
import { TEAMS, PLAYBOOK_TEAMS, teamByCode } from "../../../js/render/teams.js";
import { ALL, GROUPS, byId, teamLook } from "../situation-words.js";
import { gfxFlag } from "../../../js/gameday/gfx-gate.js";
import { outcomeOf, gradeOf, reasonOf, screenSummary } from "../hud/result-model.js";
import { SNAP_OPTIONS } from "../options.js";
import { LEGAL, legalScreen, bookOption } from "../hud/screen-path.js";
import { savedDailyFor, snapshotDaily } from "../resume.js";

const num = (v) => (typeof v === "number" && Number.isFinite(v) ? v : null);
const one = (v) => v.toFixed(1);
export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;
export const signed = (v) => {
  const n = Math.round(v) || 0;
  return `${n > 0 ? "+" : ""}${n}`;
};
// The display face has no minus sign of its own.
export const playGrade = (v) => playText(v).replace("−", "-");

// The link to the main game keeps the renderer that was asked for.
export function mainGameHref(search = "") {
  const gfx = gfxFlag(search);
  return gfx ? `../?gfx=${encodeURIComponent(gfx)}` : "../";
}

// ------------------------------------------------------------ colors

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const hex = (c) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, "0")).join("")}`;
const lum = (c) => {
  const [r, g, b] = rgb(c).map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
export const contrast = (a, b) => {
  const [x, y] = [lum(a) + 0.05, lum(b) + 0.05];
  return Math.max(x, y) / Math.min(x, y);
};
const mix = (a, b, k) => hex(rgb(a).map((v, i) => v + (rgb(b)[i] - v) * k));
const chroma = (c) => {
  const v = rgb(c);
  return Math.max(...v) - Math.min(...v);
};

// The team's color that shows on a dark ground: its own, its trim, or its own lifted.
export function glowOf(color, trim, ground = "#12141a") {
  const picks = [color, trim].filter((c) => chroma(c) > 60);
  const good = picks.find((c) => contrast(c, ground) >= 4.5);
  if (good) return good;
  const base = picks[0] || (lum(trim) > lum(color) ? trim : color);
  for (let k = 0.1; k < 1; k += 0.05) {
    const c = mix(base, "#ffffff", k);
    if (contrast(c, ground) >= 4.5) return c;
  }
  return "#ffffff";
}

// A team's color as light behind white type: dark ones lifted, pale ones deepened.
export function washOf(color, trim) {
  let base = color;
  if (chroma(color) < 24) base = chroma(trim) > 60 ? mix(trim, "#1a1d25", 0.45) : "#4a5160";
  const v = rgb(base);
  const top = Math.max(...v, 1);
  if (top < 150) base = hex(v.map((c) => (c * 150) / top));
  for (let k = 0; k < 0.9; k += 0.05) {
    const c = mix(base, "#08090c", k);
    if (contrast(c, "#ffffff") >= 4.6) return c;
  }
  return "#2a2e38";
}

export function look(team) {
  const t = teamLook(team);
  return { ...t, code: team.abbr || "", name: team.label, glow: glowOf(t.color, t.trim), wash: washOf(t.color, t.trim) };
}

const KICKOFF = { day: "Day game", dusk: "Dusk kickoff", night: "Night game" };
const SKY = { clear: "Clear", wind: "Windy", rain: "Rain", snow: "Snow" };

export function matchup(theme, weather = null) {
  if (!theme) return null;
  const us = look(theme.road ? theme.away : theme.home);
  const them = look(theme.road ? theme.home : theme.away);
  const kind = (weather && weather.kind) || theme.weather || "clear";
  const mph = weather && weather.mph >= 5 ? weather.mph : 0;
  const sky = kind === "wind" && mph ? `${mph} mph wind` : `${SKY[kind] || "Clear"}${mph ? `, ${mph} mph wind` : ""}`;
  return { us, them, road: !!theme.road, joiner: theme.road ? "at" : "vs", kickoff: KICKOFF[theme.time] || "", sky, time: theme.time, weather: kind };
}

// ------------------------------------------------------------ dates

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
function dateOf(key) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key || "");
  return m ? new Date(Date.UTC(+m[1], +m[2] - 1, +m[3])) : null;
}
export function dateText(key, { weekday = false, year = false } = {}) {
  const d = dateOf(key);
  if (!d) return key || "";
  return `${weekday ? `${DAYS[d.getUTCDay()]}, ` : ""}${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}${year ? `, ${d.getUTCFullYear()}` : ""}`;
}

// ------------------------------------------------------------ grades

const TIERS = ["dime", "plus", "even", "minus", "danger", "none"];
export const tier = (m) => (TIERS.includes(m) ? m : "none");
export const toneOf = (grade) => (grade === null ? "even" : grade >= 70 ? "good" : grade >= 60 ? "even" : "bad");

// A snap as the result bar words it: { outcome, reason }. `s` is the play
// itself, where it is still at hand.
export function snapWords(x, s = null) {
  const o = x.result && x.result.kind ? outcomeOf(s, x) : null;
  return { outcome: o ? [o.title, o.yards].filter(Boolean).join(" ") : "", reason: x.grade ? screenSummary(s, x) || reasonOf(s, x).text : "" };
}

// Keeps those words on a snap just recorded, for the menus and a resumed Daily.
export function tellSnap(x, s) {
  if (!x || !x.grade || x.told) return;
  const sc = x.scenario;
  const down = sc && !sc.isTwoPt && [sc.down, sc.togo, sc.los].every(Number.isFinite) ? downWords(sc.down, sc.togo, sc.los) : "";
  x.told = { ...snapWords(x, s), ...(down ? { down } : {}) };
}

export function snapRow(x, i = 0) {
  const g = x.grade || {};
  const { tier: t, text, label } = gradeOf(g);
  const kept = !!x.told && typeof x.told.outcome === "string" && typeof x.told.reason === "string";
  const told = kept ? x.told : snapWords(x);
  // (A snap saved before these words were kept has no reason to give.)
  const why = kept || g.why || (g.notes && g.notes[0]) ? told.reason : "";
  return { n: i + 1, tier: t, grade: text, play: x.called || x.concept || `Snap ${i + 1}`, coverage: x.coverage || g.coverage || "", outcome: told.outcome, label, why };
}

export function statLine(s = {}) {
  const v = (k) => num(s[k]) || 0;
  const stats = { att: v("att"), comp: v("comp"), yds: v("yds"), td: v("td"), ints: v("ints"), sacks: v("sacks") };
  return [
    { label: "Comp", value: `${stats.comp}/${stats.att}` },
    { label: "Yards", value: String(Math.round(stats.yds) || 0) },
    { label: "TD", value: String(stats.td) },
    { label: "INT", value: String(stats.ints) },
    { label: "Rating", value: one(passerRating(stats)) },
  ];
}

// Five pips: what each snap earned, which is next, which are to come.
export function pips(marks, total = 5, next = -1) {
  return Array.from({ length: total }, (_, i) => (i < marks.length ? tier(marks[i]) : i === next ? "next" : "open"));
}

// ------------------------------------------------------------ the Daily

// Where he stands with today's five under `book`.
export function dailyState(prefs, dateKey, book) {
  const today = prefs.daily && prefs.daily[dateKey];
  const kept = today && today.done ? today : null;
  const saved = savedDailyFor(prefs, dateKey, book);
  const any = prefs.dailyResume && prefs.dailyResume[dateKey];
  const other = !saved && any && any.playbook !== book && PLAYBOOKS[any.playbook] ? savedDailyFor(prefs, dateKey, any.playbook) : null;
  const grade = kept ? num(kept.grade) : null;
  const result = kept ? { grade, text: grade === null ? "–" : one(grade), band: grade === null ? "Played" : bandOf(grade), tone: toneOf(grade), rating: num(kept.rating), marks: pips(Array.isArray(kept.marks) ? kept.marks : []), share: kept.share || "" } : null;
  const run = saved || other;
  const progress = run ? { snap: run.index + 1, total: run.total, played: run.index, book: run.playbook, bookName: PLAYBOOKS[run.playbook].displayName, marks: pips(run.snaps.map((x) => tierOf(num(x && x.grade && x.grade.play))), run.total, run.index) } : null;
  return {
    number: dailyNumber(dateKey),
    date: dateText(dateKey, { weekday: true }),
    status: saved ? "resume" : other ? "other" : result ? "done" : "new",
    progress,
    result,
    marks: saved ? progress.marks : result ? result.marks : pips([], 5, 0),
  };
}

// The last finished days up to today, newest first.
export function history(prefs, dateKey, most = 5) {
  const days = Object.entries(prefs.daily || {}).filter(([k, d]) => d && d.done && dateOf(k) && k <= dateKey);
  days.sort((a, b) => (a[0] < b[0] ? 1 : -1));
  const graded = days.map(([, d]) => num(d.grade)).filter((g) => g !== null);
  return {
    played: days.length,
    best: graded.length ? one(Math.max(...graded)) : null,
    recent: days.slice(0, most).map(([k, d]) => ({ key: k, date: dateText(k), number: dailyNumber(k), text: num(d.grade) === null ? "–" : one(d.grade), tone: toneOf(num(d.grade)) })),
  };
}

// ------------------------------------------------------------ playbooks

const KIND = { quick: "Quick game", dropback: "Dropback", pa: "Play action", screen: "Screen", rpo: "RPO", run: "Run", trick: "Trick play" };
const pct = (v) => `${Math.round(v * 100)}%`;

// A book has two lists of plays: "daily", the wider one the Daily calls from,
// and "book", the book's own, which Situations and the Dailies from before
// the planned draw call from.
export function poolFor(dateKey = null, g = null) {
  if (g && g.mode === "situation") return "book";
  const day = (g && g.options && g.options.dateKey) || dateKey;
  return !day || PLAYBOOK_ORDER.some((id) => hasDailyPlan(day, id)) ? "daily" : "book";
}
export function bookPlays(id, pool = "daily") {
  const b = PLAYBOOKS[id];
  if (!b) return [];
  return (pool === "daily" && dailyPlays(id)) || b.plays;
}
const callName = (id, p, pool) =>
  pool === "daily" && dailyPlays(id) ? dailyPackage(id, { concept: p.concept, formation: p.formations[0] }).play.name : fitPlayName(p.name, { formation: p.formations[0], motion: p.motion || null });

export function bookCard(id, pool = "daily") {
  const b = PLAYBOOKS[id];
  const team = TEAMS[PLAYBOOK_TEAMS[id]] || { label: "", primary: b.colors.primary, secondary: b.colors.secondary };
  const t = b.tendencies;
  return {
    id,
    pool,
    name: b.displayName,
    short: b.displayName.replace(/-style$/, ""),
    style: b.qbStyle,
    say: b.identity,
    look: look(team),
    traits: b.mechanics.map(mechanicBlurb),
    tendencies: [
      { label: "Under center", value: t.underCenter, text: pct(t.underCenter) },
      { label: "Play action", value: t.playAction, text: pct(t.playAction) },
      { label: "Motion", value: t.motion, text: pct(t.motion) },
    ],
    personnel: Object.entries(b.personnelWeights || {}).sort((x, y) => y[1] - x[1]).map(([k]) => k),
    plays: bookPlays(id, pool).map((p, i) => ({ i, name: callName(id, p, pool), kind: KIND[p.type] || p.type, type: p.type, formation: formationWord(id, p.formations[0]) })),
  };
}
export const bookCards = (pool = "daily") => PLAYBOOK_ORDER.map((id) => bookCard(id, pool));

// One play of a book drawn from above, in yards from the ball: x across, y downfield.
export const DIAGRAM = { half: 24, back: 9, ahead: 21 };
// The routes and the outlet as the game calls them (game.js snapSetup).
export const bookRoutes = (concept, form) => calledRoutes(concept, form, { protection: CONCEPTS[concept].checkRelease ? "check" : null });
// Whether screens are played under the pass interference rule: as the game
// under way has it, or as a new one would.
export function screenRulesFor(info = null) {
  const s = info && info.inGame && info.app && info.app.state;
  if (s && s.setup) return !!s.setup.screenRules;
  const o = info && info.inGame && info.game && info.game.options && info.game.options.snapOptions;
  return !!(o || SNAP_OPTIONS).screenRules;
}
export function bookDiagram(id, i = 0, pool = "daily", rules = screenRulesFor()) {
  const p = bookPlays(id, pool)[i];
  const form = p.formations[0];
  const c = CONCEPTS[p.concept];
  const los = 40;
  const men = alignFormation(form, 1, CENTER_X, los, { condensed: !!p.condensed });
  const { routes } = bookRoutes(p.concept, form);
  const first = (c.reads || []).find((r) => routes[r] && !ROUTES[routes[r]]?.block);
  const option = bookOption(rules, c, routes, (c.reads || []).filter((r) => routes[r]));
  const at = (x, y) => ({ x: Math.max(-DIAGRAM.half, Math.min(DIAGRAM.half, x - CENTER_X)), y: y - los });
  const cut = (pts, most) => {
    const out = [pts[0]];
    let run = 0;
    for (let k = 1; k < pts.length; k++) {
      const a = pts[k - 1];
      let b = pts[k];
      if (b.y > DIAGRAM.ahead) {
        const f = (DIAGRAM.ahead - a.y) / (b.y - a.y);
        b = { x: a.x + (b.x - a.x) * f, y: DIAGRAM.ahead };
      }
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      if (run + len > most) {
        const f = (most - run) / len;
        out.push({ x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f });
        return out;
      }
      run += len;
      out.push(b);
      if (b.y >= DIAGRAM.ahead) return out;
    }
    return out;
  };
  return men.map((m) => {
    const o = at(m.x, m.y);
    const man = { ...o, label: m.label, role: m.pos === "OL" ? "line" : m.pos === "QB" ? "qb" : "skill", kind: null, route: [], lead: false };
    const key = routes[m.role];
    if (!key) return man;
    const def = ROUTES[key] || ROUTES.go;
    man.lead = m.role === first;
    if (def.mesh) {
      const wide = p.runType === "wideZone" ? 6 : 2.5;
      return { ...man, kind: "run", lead: p.type === "run", route: [o, { x: 0.5, y: -3 }, { x: wide, y: 5 }] };
    }
    const side = Math.abs(m.x - CENTER_X) < 0.6 ? m.side || 1 : m.x < CENTER_X ? -1 : 1;
    const legal = legalScreen(rules, c.family, key) || option.includes(m.role);
    const path = legal ? buildRoutePath(key, side, m.x, los, LEGAL) : buildRoutePath(key, side, m.x, los);
    if (path.block) return { ...man, kind: "block", route: [o, { x: o.x, y: Math.min(-0.4, o.y + 1.8) }] };
    const most = def.depth === "deep" ? 40 : def.depth === "mid" ? 26 : 15;
    if (legal) man.legal = key;
    return { ...man, kind: path.stalk ? "block" : path.check ? "check" : "route", route: cut([o, ...path.pts.map((q) => at(q.x, q.y))], most) };
  });
}

// ------------------------------------------------------------ situations

export const situationCount = ALL.length;
export const situationGroups = GROUPS.map((g) => ({ ...g, count: ALL.filter((s) => s.group === g.id).length }));

export function spotWords(los) {
  const y = Math.round(los);
  return y === 50 ? "Midfield" : y < 50 ? `Own ${Math.max(1, y)}` : `Opp ${Math.max(1, 100 - y)}`;
}
export const downWords = (down, togo, los) => `${downLabel(down)} & ${los + togo >= 100 ? "Goal" : Math.max(1, Math.round(togo))}`;

const side = (code, points) => {
  const t = look(teamByCode(code));
  // (The code the score bug shows.)
  return { ...t, code: code || t.code, points };
};

export function situationCard(id) {
  const w = byId(id);
  if (!w) return null;
  const s = w.sit.start;
  return {
    ...w,
    us: side(w.sit.offense, s.us),
    them: side(w.sit.defense, s.them),
    difficulty: w.sit.difficulty,
    down: downWords(s.down, s.togo, s.los),
    ball: spotWords(s.los),
    toGo: 100 - Math.round(s.los),
    los: s.los,
    ours: s.timeouts,
    theirs: s.oppTimeouts,
    period: `${downLabel(s.quarter)} quarter`,
  };
}
export const situationCards = () => ALL.map((s) => situationCard(s.id));

// Easy or fairly easy: what a new player is offered first.
export const gentle = (c) => c.difficulty <= 2;

// The day's featured situation. A new player gets one of the easier ones.
export function featuredFor(cards, number, newcomer = false) {
  const easy = newcomer ? cards.filter(gentle) : [];
  const from = easy.length ? easy : cards;
  // (Days before the first Daily have numbers below zero.)
  const n = Number.isFinite(number) ? Math.trunc(number) : 0;
  return from[(((n * 7) % from.length) + from.length) % from.length];
}

// ------------------------------------------------------------ in a game

// The score it takes to make up `short` points.
const scoresFor = (short) => (short > 16 ? "Three scores" : short > 8 ? "Two scores" : short === 8 ? "Touchdown and two" : short > 3 ? "Touchdown" : "Field goal");
// The same where no two-point try is offered and a touchdown is worth 7.
const scoresIn = (goal, short) => (goal.tryChoice ? scoresFor(short) : short > 14 ? "Three scores" : short > 7 ? "Two scores" : scoresFor(short));

// What a situation asks for with the score as it stands, reckoned as the
// card in play reckons it (needNow in ui/situations-ui.js). Off a try it
// also counts points already scored before the half, and asks for the win
// where a tie doesn't clear the situation.
export function needLive(sit, s, goingForTwo = false) {
  const goal = sit.goal || {};
  const margin = s.us - s.them;
  const regime = clockRegime({ ...s, over: null }, sit.goal);
  if (s.pendingTry) {
    // (The try the chart in play suggests, unless one is under way.)
    const two = goingForTwo || (s.quarter === 4 && s.clock <= 600 && (margin === -2 || (s.clock <= 300 && (margin === -5 || margin === 1))));
    const pts = two ? 2 : 1;
    if (goal.kind === "score_half") {
      const short = Math.max(goal.targetPoints ?? 3, s.them - sit.start.them) - (s.us - sit.start.us);
      if (short <= 0) return "No more points";
      if (short <= 2) return goingForTwo ? "Convert the two" : `${plural(short, "point")} on the try`;
      return `${scoresFor(short - pts)} after the try`;
    }
    if (margin > 0) return `Hold the ${margin}-point lead`;
    const short = margin === 0 ? 1 : (goal.kind === "tie_or_win" ? 0 : 1) - margin;
    if (short <= 2) {
      const n = goingForTwo ? 2 : short;
      return `${goingForTwo ? "Convert" : plural(n, "point")} to ${margin + n === 0 ? "tie" : "lead"}`;
    }
    return `${scoresFor(short - pts)} after the try`;
  }
  if (goal.kind === "score_half") {
    const short = Math.max(goal.targetPoints ?? 3, s.them - sit.start.them) - (s.us - sit.start.us);
    return short <= 0 ? "No more points" : `${scoresIn(goal, short)} before the half`;
  }
  if (s.quarter === 2 && regime.mode === "hurry") return regime.need === "fg" ? "Field goal before the half" : "Touchdown before the half";
  if (margin > 0) return regime.mode === "run-out" ? "Run out the clock" : `Hold the ${margin}-point lead`;
  if (goal.kind === "win" || goal.kind === "hold_lead") {
    const short = 1 - margin;
    return short > (goal.tryChoice ? 8 : 7) ? scoresIn(goal, short) : `${scoresIn(goal, short)} to win`;
  }
  if (goal.tryChoice === false && margin < -7) return scoresIn(goal, -margin);
  if (margin < -16) return "Three scores";
  if (margin < -8) return "Two scores";
  if (margin === -8) return "Touchdown and two to tie";
  const kick = margin > -4;
  return `${kick ? "Field goal" : "Touchdown"} to ${margin + (kick ? 3 : 7) > 0 ? "win" : "tie"}`;
}

// What the pause menu says about the game under it. `elapsed`: seconds of a
// situation play that its clock has yet to take off.
export function gameState(g, theme, dateKey, elapsed = null) {
  const book = PLAYBOOKS[g.options && g.options.playbook];
  const base = { book: book ? book.displayName : "", bookId: book ? book.id : null, pool: poolFor(dateKey, g), match: matchup(theme, g.weather), snaps: g.snaps.map(snapRow), stats: statLine(g.stats), played: g.snaps.length };
  if (g.mode === "situation") {
    const card = situationCard(g.situation.id);
    const sg = g.sitGame || {};
    const ser = sg.series || sg;
    const live = sg.series && !sg.series.over;
    const sit = g.situation;
    const two = !!g.pendingTwoPt;
    const trying = two || !!ser.pendingTry;
    const timed = Number.isFinite(elapsed) && !trying && !ser.untimedDown;
    const moved = Number.isFinite(ser.us) && Number.isFinite(ser.them) && (trying || ser.us !== sit.start.us || ser.them !== sit.start.them);
    const los = trying ? 98 : live ? ser.los : null;
    // (Over the replay of the last snap the game has yet to be called.)
    const last = sg.endQuarter || 4;
    const decided = !!sg.over || (!!sg.series && !!ser.over && !trying && (ser.quarter > last || (ser.quarter === last && ser.clock <= 0)));
    const us = side(sit.offense, ser.us ?? 0);
    const them = side(sit.defense, ser.them ?? 0);
    return {
      ...base,
      match: base.match && { ...base.match, us: { ...base.match.us, code: us.code }, them: { ...base.match.them, code: them.code } },
      kind: "situation",
      over: card ? card.event : g.situation.game,
      title: card ? card.name : g.situation.title,
      need: decided ? "" : moved ? needLive(sit, ser, two) : card ? card.need : "",
      us,
      them,
      clock: clockText(timed ? Math.max(0, (ser.clock ?? 0) - elapsed) : ser.clock ?? 0),
      period: ser.quarter ? `${downLabel(ser.quarter)} quarter` : "",
      down: two ? "2-pt try" : trying ? "Touchdown, try next" : live ? downWords(ser.down, ser.togo, ser.los) : "",
      ball: los === null ? "" : spotWords(los),
      los,
      ours: ser.timeouts ?? 0,
      theirs: ser.oppTimeouts ?? 0,
      // (The passer rating belongs to the Daily.)
      stats: base.stats.slice(0, 4),
    };
  }
  const grade = g.snaps.length ? gameGrade(g) : null;
  const next = Math.min(g.index, g.total - 1);
  const today = g.options.dateKey || dateKey;
  const past = pastDay(g, dateKey);
  return {
    ...base,
    kind: "daily",
    over: `Daily No. ${dailyNumber(today)}`,
    title: past ? dateText(today, { weekday: true }) : "Today's five",
    snap: next + 1,
    total: g.total,
    grade: grade === null ? null : one(grade),
    band: grade === null ? "" : bandOf(grade),
    tone: toneOf(grade),
    marks: pips(base.snaps.map((x) => x.tier), g.total, g.over ? -1 : next),
    kept: !past && !!snapshotDaily(g, dateKey),
  };
}

// ------------------------------------------------------------ leaving a game

// Whether a Daily's day is over: `today` has moved past the day it began on.
export const pastDay = (g, today) => !!g && g.mode === "daily" && !!today && !!g.options && !!g.options.dateKey && g.options.dateKey < today;

// What follows a finished Daily on its end screen, the leading action first.
// `next`: the number of a newer day's Daily waiting to be played.
export function finalActs({ next = null, situations = true } = {}) {
  const lead = next !== null ? "daily" : situations ? "situations" : "menu";
  const acts = {
    daily: { id: "daily", label: `Play Daily No. ${next}` },
    situations: { id: "situations", label: lead === "situations" ? "Play Situations" : "Situations" },
    again: { id: "again", label: "Play it again" },
    menu: { id: "menu", label: "Menu" },
  };
  const ids = [lead, ...["situations", "again", "menu"].filter((id) => id !== lead && (situations || id !== "situations"))];
  return ids.map((id) => ({ ...acts[id], lead: id === lead }));
}

// Whether `g` replays a Daily whose result is already in. (The game itself
// learns that only with its first snap.)
export function isReplay(g, prefs) {
  if (!g || g.mode !== "daily" || g.over) return false;
  const day = g.options && g.options.dateKey;
  const saved = prefs && prefs.daily && day ? prefs.daily[day] : null;
  return !!g.kept || !!(saved && saved.done);
}

// The same question for a Daily whose day is over: leaving ends it for good.
function pastAsk(g, what, { name, to, pending, lost, replay }) {
  const n = g.snaps.length;
  const no = `Daily No. ${dailyNumber(g.options.dateKey)}`;
  const ask = (title, say, yes, danger = true) => ({ title, say, yes, no: "Keep playing", danger });
  const gone = replay ? `Leaving ends this practice replay. Your finished result for ${no} is safe.` : `A new day has started, so you can't come back to ${no} if you leave. ${n ? `${n === 1 ? "Your first snap" : `Your ${n} snaps`} won't count.` : "You haven't finished a snap yet."}${pending ? " The snap being graded won't count either." : ""}`;
  const risk = !replay && (!!n || pending);
  switch (what) {
    case "restart":
      return ask(`Restart ${no}?`, lost, "Restart");
    case "quit":
      return ask("Quit to the main menu?", gone, "Quit to menu", risk);
    case "book":
      return ask(`Switch to ${name}?`, `${no} starts again with the new playbook. ${lost}`, "Switch and restart");
    case "main":
      return ask("Leave for the main game?", gone, "Go to main game", risk);
    case "switch":
      return ask(`Leave for ${to}?`, gone, "Leave and play", risk);
    default:
      throw new Error(`unknown way out: ${what}`);
  }
}

// What is asked before `what` ends the game in progress, or null when nothing
// would be lost. `what`: "restart", "quit", "switch", "book", "main".
// `filmed`: one more snap is over and will count as he leaves.
// `replay`: the day's result is already in (isReplay).
export function leaveAsk(g, what, { dateKey, book = null, to = "", pending = false, filmed = false, replay = false } = {}) {
  if (!g || g.over) return null;
  if (filmed && g.mode === "daily") g = { ...g, index: g.index + 1, snaps: [...g.snaps, { result: {}, grade: {} }] };
  const sit = g.mode === "situation";
  const n = g.snaps.length;
  const name = book && PLAYBOOKS[book] ? PLAYBOOKS[book].displayName : "";
  const lost = sit ? "Your progress in this situation will be lost." : n ? (n === 1 ? "Your first snap will be cleared." : `The ${plural(n, "snap")} you've played will be cleared.`) : "The snap in progress will be dropped.";
  const kept = n === 1 ? "Your first snap is" : `Your ${n} snaps are`;
  const ask = (title, say, yes, danger = true) => ({ title, say, yes, no: "Keep playing", danger });
  if (pastDay(g, dateKey)) return pastAsk(g, what, { name, to, pending, lost, replay: replay || !!g.kept });
  if (pending && !sit && (what === "quit" || what === "main" || what === "switch")) {
    const wait = `This snap is still being graded and won't count if you leave now.${n ? ` The ${n === 1 ? "snap" : plural(n, "snap")} before it ${n === 1 ? "is" : "are"} saved.` : ""}`;
    if (what === "quit") return ask("Quit to the main menu?", wait, "Quit to menu");
    return what === "main" ? ask("Leave for the main game?", wait, "Go to main game") : ask(`Leave for ${to}?`, wait, "Leave and play");
  }
  switch (what) {
    case "restart":
      return ask(sit ? "Restart this situation?" : "Restart today's five?", lost, "Restart");
    case "quit":
      if (!sit && snapshotDaily(g, dateKey)) return ask("Quit to the main menu?", `${kept} saved. Resume from snap ${g.index + 1} whenever you come back today.`, "Quit to menu", false);
      if (n && !sit) return ask("Quit to the main menu?", lost, "Quit to menu");
      return ask("Quit to the main menu?", sit ? lost : "You haven't finished a snap yet, so there's nothing to save.", "Quit to menu", sit);
    case "book":
      return ask(`Switch to ${name}?`, `${sit ? "This situation starts again" : "Today's five starts again"} with the new playbook. ${lost}`, "Switch and restart");
    case "main":
      if (!sit && snapshotDaily(g, dateKey)) return ask("Leave for the main game?", `${kept} saved for when you come back.`, "Go to main game", false);
      // (Asked even with nothing to lose: on a phone the link can open under the Menu button.)
      if (!sit && !n) return ask("Leave for the main game?", "You haven't finished a snap yet, so there's nothing to save.", "Go to main game", false);
      return sit ? ask("Leave for the main game?", lost, "Go to main game") : null;
    case "switch":
      if (!sit && snapshotDaily(g, dateKey)) return ask(`Leave for ${to}?`, `${kept} saved. Resume today's five from the main menu.`, "Leave and play", false);
      return ask(`Leave for ${to}?`, lost, "Leave and play");
    default:
      throw new Error(`unknown way out: ${what}`);
  }
}

// What is asked on the start menu before saved progress is thrown away.
export function discardAsk(state, book = null) {
  const p = state.progress;
  if (!p) return null;
  const lost = `The ${p.played === 1 ? "snap" : plural(p.played, "snap")} you played with ${p.bookName} will be cleared.`;
  if (book && PLAYBOOKS[book]) return { title: `Start over with ${PLAYBOOKS[book].displayName}?`, say: lost, yes: "Start over", no: "Cancel", danger: true };
  return { title: "Start today's five over?", say: lost, yes: "Start over", no: "Cancel", danger: true };
}

// ------------------------------------------------------------ the end

export function dailyFinal(g, dateKey) {
  const grade = gameGrade(g);
  const day = dayCeiling(g.snaps.map((x) => x.grade));
  const book = PLAYBOOKS[g.options && g.options.playbook];
  const kept = g.kept ? num(g.kept.grade) : null;
  return {
    over: `Daily No. ${dailyNumber((g.options && g.options.dateKey) || dateKey)}`,
    book: book ? book.displayName : "",
    grade,
    text: grade === null ? "–" : one(grade),
    band: grade === null ? "Not graded" : bandOf(grade),
    tone: toneOf(grade),
    best: grade === null ? null : day.best,
    perfect: grade !== null && day.best !== null && day.perfect,
    ceiling: grade === null || day.best === null ? "" : day.perfect ? "Every play earned the answer's worth: that's the best possible grade today." : `Best possible today: ${one(day.best)}`,
    replay: !!g.kept,
    kept: g.kept ? `The day's result is still ${kept === null ? "Not graded" : `${one(kept)} · ${bandOf(kept)}`}.` : "",
    stats: statLine(g.stats),
    snaps: g.snaps.map(snapRow),
  };
}

export function verdictOf(sit, over) {
  const goal = sit.goal && sit.goal.kind;
  if (over.achieved) return { tone: "good", text: over.status === "tie" && goal === "tie_or_win" ? "Overtime forced" : "Situation cleared" };
  if (goal === "score_half") return over.status === "tie" ? { tone: "even", text: "Short of target" } : { tone: "bad", text: "Empty at halftime" };
  if (over.status === "tie") return { tone: "even", text: "Tied, short of a win" };
  return { tone: "bad", text: "Short at the whistle" };
}

const DRIVE = { td: "Touchdown", fg: "Field goal", punt: "Punt", downs: "Turnover on downs", int: "Interception", safety: "Safety", clock: "Clock ran out", expired: "Clock ran out", fumble: "Fumble lost", fgMiss: "Missed field goal" };

export function situationFinal(g) {
  const sit = g.situation;
  const sg = g.sitGame;
  const over = sg.over || { status: "loss", achieved: false, us: sg.us, them: sg.them, reason: "Final whistle.", drives: sg.drives || [] };
  const card = situationCard(sit.id);
  const grade = gameGrade(g);
  const us = side(sit.offense, over.us ?? 0);
  const them = side(sit.defense, over.them ?? 0);
  const v = verdictOf(sit, over);
  return {
    ...v,
    reason: over.reason || "Final whistle.",
    summary: over.summary && over.reason && over.summary.startsWith(over.reason) ? over.summary.slice(over.reason.length).replace(/^\s*\((.*)\)\.?$/, "$1") : "",
    title: card ? card.name : sit.title,
    event: card ? card.event : sit.game,
    us,
    them,
    grade: grade === null ? null : one(grade),
    band: grade === null ? "No passing snaps graded" : bandOf(grade),
    gradeTone: toneOf(grade),
    // (No rating where nothing was thrown.)
    stats: statLine(g.stats).slice(0, g.stats && g.stats.att > 0 ? 5 : 4),
    real: sit.outcome ? { head: [sit.game, dateText(sit.date, { year: true })].filter(Boolean).join(" · "), text: sit.outcome } : null,
    drives: (over.drives || []).map((d) => {
      const kind = (d.over && d.over.kind) || d.outcome || d.kind || "";
      const text = d.note || (d.over && d.over.note) || DRIVE[kind] || (kind ? kind[0].toUpperCase() + kind.slice(1) : "Drive");
      return {
        team: d.side === "us" ? us : them,
        ours: d.side === "us",
        text,
        extra: d.kickoff && d.kickoff.kind === "onside" ? d.kickoff.note || "" : "",
        points: d.points > 0 ? `+${d.points}` : d.points < 0 ? String(d.points) : "",
        plays: d.plays > 0 ? plural(d.plays, "play") : "",
      };
    }),
    snaps: g.snaps.map(snapRow),
  };
}

// "Subject: the rest" as its two parts.
export function creditRow(line) {
  const m = /^([^:]{2,48}):\s+(.+)$/s.exec(line);
  return m ? { head: m[1], text: m[2] } : { head: "", text: line };
}
