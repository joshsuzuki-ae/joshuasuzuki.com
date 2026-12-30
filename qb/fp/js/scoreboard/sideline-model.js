// What the sideline card says between possessions, read from the game:
// each drive since the player last had the ball, what it scored, how long
// it took and where the ball goes next. No DOM here.
import { QUARTER, clockText, spotText, downText, fieldGoal } from "../../../js/sim/series.js";
import { teamByCode } from "../../../js/render/teams.js";
import { boardTeam } from "../../../js/gameday/scoreboard.js";

const num = (v) => Number.isFinite(v);
const KINDS = new Set(["opp", "safety", "fg", "pat", "onside", "halftime"]);

const TRY = { pat: ["Extra point good", "Extra point missed"], two: ["Two-point good", "Two-point failed"] };
const tryWords = (kind, good) => (TRY[kind] ? TRY[kind][good ? 0 : 1] : "");

// The opponent's try is kept only in the drive's note.
function oppTry(d) {
  const m = /\((PAT|2-pt) (good|missed|failed)\)/.exec(d.note || "");
  if (m) return tryWords(m[1] === "PAT" ? "pat" : "two", m[2] === "good");
  return d.points === 8 ? TRY.two[0] : d.points === 7 ? TRY.pat[0] : "";
}

// The heading without the words every sideline view shares.
export function headingOf(tag) {
  return String(tag || "").replace(/^From your sideline\s*·\s*/i, "").trim();
}

const elapsed = (q0, c0, q1, c1) => (num(q0) && num(c0) && num(q1) && num(c1) ? Math.max(0, (q1 - q0) * QUARTER + (c0 - c1)) : null);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;
// A spot said from the player's side, so it reads the same beside either
// team's name. `los` counts from the player's goal line.
function sideSpot(los, us, them) {
  const y = Math.round(los);
  if (y === 50) return "50";
  return y < 50 ? `${us} ${Math.max(1, y)}` : `${them} ${Math.max(1, 100 - y)}`;
}
const kickWords = (k) => (!k ? "" : k.kind === "onside" ? (k.recovered ? "Onside kick recovered" : "Onside kick failed") : k.touchback ? "Touchback" : "Kickoff return");

function teamsOf(view, game, theme) {
  const live = view.board && view.board.live && view.board.live.teams;
  const sit = game.situation || (game.sitGame && game.sitGame.situation);
  if (!sit || !sit.offense || !sit.defense) return null;
  const fits = theme && !!theme.road === !!game.road && theme.home && theme.away;
  const side = (i, code, own) => {
    const abbr = String(code).toUpperCase();
    const t = live && live[i] && live[i].abbr === abbr ? live[i] : boardTeam(own || teamByCode(code) || { abbr }, { abbr });
    return { abbr, primary: t.primary, secondary: t.secondary };
  };
  return [side(0, sit.offense, fits && (theme.road ? theme.away : theme.home)), side(1, sit.defense, fits && (theme.road ? theme.home : theme.away))];
}

// Points a drive put up: `by` is "us" or "them".
const scored = (points, owner) => {
  if (!num(points) || !points) return null;
  const by = points > 0 ? owner : owner === "us" ? "them" : "us";
  return { n: Math.abs(points), by, tone: by === "us" ? "good" : "bad" };
};

function stats(plays, yards, time) {
  return { plays: plays > 0 ? plays : null, yards: plays > 0 && num(yards) ? Math.round(yards) : null, time: num(time) ? clockText(time) : "" };
}

// The player's own drive, from the series just ended or its archived copy.
function ownDrive(d, dist) {
  const o = d.over;
  if (!o || !num(d.startLos) || !num(d.endLos) || !num(d.plays)) return null;
  const time = elapsed(d.startQuarter, d.startClock, d.endQuarter, d.endClock);
  if (time === null) return null;
  const kick = num(dist) ? dist : fieldGoal({ los: d.endLos }).dist;
  let title, tone = "bad", detail = "";
  switch (o.kind) {
    case "td":
      title = "Touchdown"; tone = "good";
      detail = o.tryKind === "none" ? "As time expired" : tryWords(o.tryKind, o.tryGood);
      break;
    case "fg": title = `${kick}-yd field goal`; tone = "good"; break;
    case "fgMiss": title = `${kick}-yd FG missed`; break;
    case "punt": {
      title = "Punt"; tone = "";
      const net = num(o.oppSpot) ? Math.round(100 - o.oppSpot - d.endLos) : 0;
      detail = o.touchback ? "Touchback" : net > 0 ? `${net} net yards` : "";
      break;
    }
    case "int": title = o.points < 0 ? "Pick six" : "Interception"; break;
    case "fumble": title = "Fumble lost"; break;
    case "downs": title = "Turnover on downs"; break;
    case "safety": title = "Safety"; break;
    case "clock": title = d.endQuarter === 2 ? "End of half" : "Time expired"; tone = ""; break;
    default: return null;
  }
  return {
    side: "us", kind: o.kind, title, tone,
    detail: detail || `From ${sideSpot(d.startLos, "your", "their")}`,
    ...stats(d.plays, d.endLos - d.startLos, time),
    points: scored(o.points ?? d.points, "us"),
  };
}

// The opponent's drive. `lead` says how it came by the ball when that
// matters most. `kicked`: it began with a kickoff, so say where.
function theirDrive(d, lead, kicked = false) {
  if (!d || !num(d.startSpot) || !num(d.plays) || !num(d.yards) || !num(d.timeUsed)) return null;
  const kick = fieldGoal({ los: d.startSpot + d.yards }).dist;
  let title, tone = "good", extra = "", points = scored(d.points, "them");
  switch (d.outcome) {
    case "td": title = "Touchdown"; tone = "bad"; extra = oppTry(d); break;
    case "fg": title = `${kick}-yd field goal`; tone = "bad"; break;
    case "fgMiss": title = `${kick}-yd FG missed`; break;
    case "punt": title = d.plays <= 3 ? "3-and-out" : "Punt"; tone = d.plays <= 3 ? "good" : ""; break;
    case "int": title = "Interception"; break;
    case "fumble": title = "Fumble lost"; break;
    case "downs": title = "Stopped on downs"; break;
    case "safety": title = "Safety"; points = scored(-2, "them"); break;
    case "clock": title = d.endQuarter === 2 ? "End of half" : "Time expired"; tone = ""; break;
    default: return null;
  }
  const used = d.ourTimeoutsUsed > 0 ? `You used ${plural(d.ourTimeoutsUsed, "timeout")}` : "";
  const said = [lead, used, extra].filter(Boolean).slice(0, 2);
  // (Not "Kickoff return": under a touchdown that reads as a return score.)
  const from = `From ${sideSpot(100 - d.startSpot, "your", "their")}`;
  if (kicked && said.length < 2) said.unshift(from);
  return {
    side: "them", kind: d.outcome, title, tone,
    detail: said.length ? said.join(" · ") : from,
    ...stats(d.plays, d.yards, d.timeUsed),
    points,
  };
}

const ofSeries = (s) => ({ startQuarter: s.startQuarter, startClock: s.startClock, endQuarter: s.quarter, endClock: s.clock, startLos: s.startLos, endLos: s.los, plays: Array.isArray(s.plays) ? s.plays.length : NaN, points: s.points, over: s.over });

function takeOver(s, note) {
  if (!s || s.over || !num(s.los) || !num(s.down) || !num(s.togo)) return null;
  return { side: "us", label: "You take over", main: downText(s), spot: spotText(s.los), note, los: s.los };
}

// What follows a drive that has ended and not yet been played on from.
function afterDrive(g, s, them) {
  const o = s.over, end = num(g.endQuarter) ? g.endQuarter : 4;
  if (s.quarter > end || (s.quarter === end && s.clock <= 0)) return { side: "", label: "Next", main: s.quarter === 2 ? "End of half" : "Final", spot: "", note: "", los: null };
  if (s.quarter === 2 && s.clock <= 0) return { side: "", label: "Next", main: "Halftime", spot: "", note: `${them} receives to start the second half`, los: null };
  if (o.kind === "td" || o.kind === "fg") return { side: "", label: "Next", main: "Kickoff", spot: "", note: `${them} receives`, los: null };
  if (!num(o.oppSpot)) return null;
  const los = 100 - o.oppSpot;
  return { side: "them", label: `${them} takes over`, main: downText({ down: 1, togo: Math.min(10, 100 - o.oppSpot), los: o.oppSpot }), spot: sideSpot(los, "YOUR", "THEIR"), note: "", los };
}

function standing(us, them) {
  if (!num(us) || !num(them)) return null;
  const m = us - them;
  return { us, them, words: m === 0 ? "Tied" : m > 0 ? `Up ${m}` : `Down ${-m}`, tone: m > 0 ? "good" : m < 0 ? "bad" : "" };
}

// The archived drive of the player's that `over` ended.
function archived(g, over) {
  const list = Array.isArray(g.drives) ? g.drives : [];
  for (let i = list.length - 1; i >= 0; i--) {
    const d = list[i];
    if (d && d.side === "us") return !over || d.over === over || (d.over && d.over.kind === over.kind && d.over.note === over.note) ? d : null;
  }
  return null;
}

// { kind, heading, teams, drives, half, next, score } for a sideline view,
// or null when the game doesn't hold what the view tells of.
//   half  index of the drive that halftime comes before (drives.length: after them all), or -1
export function sidelineModel(view, app) {
  const game = app && app.game, g = game && game.sitGame;
  if (!view || !g || !KINDS.has(view.kind)) return null;
  const teams = teamsOf(view, game, app.theme);
  if (!teams) return null;
  const them = teams[1].abbr, heading = headingOf(view.tag);

  if (view.kind === "fg" || view.kind === "pat") {
    const s = g.series, o = s && s.over, sp = game.specialResult;
    if (!o || game.recap) return null;
    if (view.kind === "fg" && !(sp && sp.kind === "fg" && num(sp.dist) && (o.kind === "fg" || o.kind === "fgMiss"))) return null;
    if (view.kind === "pat" && !(o.kind === "td" && o.tryKind === "pat")) return null;
    const drive = ownDrive(ofSeries(s), view.kind === "fg" ? sp.dist : undefined);
    const next = drive && afterDrive(g, s, them);
    if (!next) return null;
    return { kind: view.kind, heading: heading || (view.kind === "fg" ? "Field goal" : "Extra point"), teams, drives: [drive], half: -1, next, score: standing(s.us, s.them) };
  }

  const r = game.recap;
  if (!r || !r.prevOver) return null;
  const s = r.series || g.series;
  const mine = archived(g, r.prevOver);
  const own = mine && ownDrive(mine);
  if (!own) return null;
  const score = s && standing(s.us, s.them);

  if (view.kind === "onside") {
    if (r.kind !== "onsideRecovered" || !r.kickoff) return null;
    const next = takeOver(s, kickWords(r.kickoff));
    return next && { kind: "onside", heading: heading || "Onside kick", teams, drives: [own], half: -1, next, score };
  }

  if (r.kind !== "nextPossession" || !r.opponentDrive) return null;
  if (view.kind === "safety" && r.prevOver.kind !== "safety") return null;
  if (view.kind === "halftime" && !r.halftime) return null;
  const d = r.opponentDrive, k = r.kickoff;
  // Halftime falls after the player's drive when that one ran out the
  // clock, and after the opponent's otherwise.
  const half = !r.halftime ? -1 : mine.endQuarter === 2 && mine.endClock <= 0 ? 1 : 2;
  const lead = half === 1 ? "Opened the second half" : k && k.kind === "onside" ? kickWords(k) : "";
  const theirs = theirDrive(d, lead, !lead && !!k);
  if (!theirs) return null;
  const how = half === 2 ? "Second-half kickoff" : d.returnKick ? kickWords(d.returnKick) : d.outcome === "safety" ? "Free kick" : "";
  const next = takeOver(s, how);
  if (!next) return null;
  const kind = half > 0 ? "halftime" : view.kind;
  return { kind, heading: half > 0 ? "Halftime recap" : view.kind === "safety" ? "Safety & defense" : heading || "Opponent possession", teams, drives: [own, theirs], half, next, score };
}
