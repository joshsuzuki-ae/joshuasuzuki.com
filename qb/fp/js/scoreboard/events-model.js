// Which treatment the stadium's board gives the end of a drive, and the
// words it uses. Read from the series alone, which takes a result in the
// same moment the score bug does. No DOM here.
import { fieldGoal } from "../../../js/sim/series.js";
import { outcomeOf } from "./news.js";
import { seriesShown } from "./content.js";

// kind: [family, title, verdict or line, good]
//   score  a takeover in the scoring team's colors
//   kick   kicks and tries, with a verdict
//   steal  turnovers and safeties, in the colors of the team that gets the ball
//   close  halftime and the final
const LOOKS = {
  td: ["score", "TOUCHDOWN", "", true],
  pick6: ["score", "PICK SIX", "SCORES", false],
  fg: ["kick", "FIELD GOAL", "GOOD", true],
  fgMiss: ["kick", "FIELD GOAL", "NO GOOD", false],
  patGood: ["kick", "EXTRA POINT", "GOOD", true],
  patMissed: ["kick", "EXTRA POINT", "NO GOOD", false],
  twoGood: ["kick", "TWO-POINT TRY", "GOOD", true],
  twoFailed: ["kick", "TWO-POINT TRY", "FAILED", false],
  int: ["steal", "INTERCEPTION", "BALL", false],
  fumble: ["steal", "FUMBLE LOST", "BALL", false],
  downs: ["steal", "TURNOVER ON DOWNS", "BALL", false],
  safety: ["steal", "SAFETY", "+2", false],
  halftime: ["close", "HALFTIME", "", null],
  final: ["close", "FINAL", "", null],
};

export const EVENT_KINDS = Object.freeze(Object.keys(LOOKS));

const up = (s) => String(s ?? "").toUpperCase();
const nameOf = (t) => up((t && (t.name || t.abbr)) || "");

// Yards of the play that scored.
function scoredFrom(ser) {
  const plays = Array.isArray(ser.plays) ? ser.plays : [];
  const last = plays[plays.length - 1];
  if (!last || !last.td || !last.before || !Number.isFinite(last.before.los)) return 0;
  return Math.max(0, Math.round(100 - last.before.los));
}

function kickFrom(game, ser) {
  const sp = game.specialResult;
  if (sp && sp.kind === "fg" && Number.isFinite(sp.dist)) return sp.dist;
  return Number.isFinite(ser.los) ? fieldGoal(ser).dist : 0;
}

// The event for one `kind` of outcome. `teams` are the board's two teams,
// the player's first. `yards` is the length of a score or a kick. `short`
// is the line for the low, wide screen.
export function eventFor(kind, teams, yards = 0) {
  if (!Object.hasOwn(LOOKS, kind) || !teams || teams.length < 2) return null;
  const [family, title, say, good] = LOOKS[kind];
  const [us, them] = teams;
  const e = { key: "", kind, family, title, line: say, short: say, good, side: 0, mark: "", t: 1 };
  if (family === "score") {
    e.side = kind === "pick6" ? 1 : 0;
    e.short = !say && yards > 0 ? `${yards} YD` : "";
    e.line = say ? `${nameOf(teams[e.side])} ${say}` : [nameOf(us), e.short].filter(Boolean).join(" · ");
  } else if (family === "kick") {
    e.mark = kind.startsWith("two") ? "two" : "posts";
    if (kind.startsWith("fg") && yards > 0) e.title = `${yards}-YD FIELD GOAL`;
  } else if (family === "steal") {
    e.side = 1;
    e.line = `${nameOf(them)} ${say}`;
    e.short = `${up(them.abbr)} ${say}`;
  } else {
    const m = (us.points || 0) - (them.points || 0);
    e.side = m > 0 ? 0 : m < 0 ? 1 : -1;
    const lead = e.side < 0 ? "" : up(teams[e.side].abbr);
    if (kind === "final") e.line = e.side < 0 ? "TIED" : `${lead} WINS`;
    else e.line = e.side < 0 ? "TIED" : `${lead} +${Math.abs(m)}`;
    e.short = e.line;
  }
  e.key = `${kind}:${e.side}:${e.title}:${e.line}`;
  return e;
}

// The event a Situation's game stands at, or null while play goes on.
export function eventOf(game, teams) {
  if (!game || game.mode !== "situation") return null;
  const ser = seriesShown(game);
  if (!ser) return null;
  const o = outcomeOf(game, ser);
  if (!o) return null;
  let kind = o.kind;
  // A drill that ends at the half is over for good, and stays halftime.
  if (kind === "final" && ser.over && ser.over.final && ser.quarter === 2) kind = "halftime";
  const yards = kind === "td" ? scoredFrom(ser) : kind === "fg" || kind === "fgMiss" ? kickFrom(game, ser) : 0;
  return eventFor(kind, teams, yards);
}

// How the opponent's drive ended, told on the sideline: [family, title, line].
// Their scores fill the board in their colors; a stop by the player's
// defense is in green.
const THEIRS = {
  td: ["score", "TOUCHDOWN", ""],
  fg: ["score", "FIELD GOAL", ""],
  fgMiss: ["steal", "FIELD GOAL MISSED", "BALL"],
  punt: ["steal", "PUNT", "BALL"],
  int: ["steal", "INTERCEPTION", "BALL"],
  fumble: ["steal", "FUMBLE RECOVERED", "BALL"],
  downs: ["steal", "STOPPED ON DOWNS", "BALL"],
  safety: ["steal", "SAFETY", "+2"],
};

export const RECAP_KINDS = Object.freeze(Object.keys(THEIRS));

// The event for an opponent's drive ({ outcome, points, plays }).
export function theirEvent(drive, teams) {
  if (!drive || !Object.hasOwn(THEIRS, drive.outcome) || !teams || teams.length < 2) return null;
  const [family, title, say] = THEIRS[drive.outcome];
  const [us, them] = teams;
  const e = { key: "", kind: `their-${drive.outcome}`, family, title, line: "", short: "", good: family === "steal", side: family === "steal" ? 0 : 1, mark: "", t: 1 };
  if (family === "score") {
    const won = drive.points > 0 ? `+${drive.points}` : "SCORES";
    e.line = `${nameOf(them)} ${won}`;
    e.short = `${up(them.abbr)} ${won}`;
  } else {
    if (drive.outcome === "punt" && drive.plays <= 3) e.title = "3-AND-OUT";
    e.line = `${nameOf(us)} ${say}`;
    e.short = `${up(us.abbr)} ${say}`;
  }
  e.key = `${e.kind}:${e.title}:${e.line}`;
  return e;
}

// The event of a sideline `view` between drives, or null to keep the usual
// board. A kneel or spike that gives the ball away comes straight here,
// with the loss as the view's first line and on its banner, so the board
// tells that loss.
export function recapEvent(game, view, teams) {
  const r = game && game.mode === "situation" ? game.recap : null;
  if (!r || !view || r.kind !== "nextPossession" || !r.opponentDrive) return null;
  if (view.kind === "safety") return eventFor("safety", teams);
  if (view.kind !== "opp") return null;
  const lost = r.prevOver, lines = view.lines || [];
  if (lost && (lost.kind === "downs" || lost.kind === "safety") && lost.note && lines[0] === lost.note) return eventFor(lost.kind, teams);
  return r.halftime ? null : theirEvent(r.opponentDrive, teams);
}
