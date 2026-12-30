// Where a Situation stands, for the card shown while choosing the try and
// the strip under the breakdown. Pure: reads the game and runs under Node.
// What is still needed is the main game's reckoning (ui/situations-ui.js),
// corrected where that misses the goal. It asks for the same as needLive in
// menus/model.js, so keep the two in step.
import { needNow } from "../../../js/ui/situations-ui.js";
import { clockRegime } from "../../../js/sim/series.js";
import { gameGrade } from "../../../js/sim/game.js";
import { passerRating, bandOf } from "../../../js/sim/grading.js";
import { byId } from "../situation-words.js";

const NEED = {
  "Run out clock": "Run out the clock",
  "Then 3 scores": "Then 3 more scores",
  "Then 2 scores": "Then 2 more scores",
  "Then need TD": "Then another TD",
  "Then need FG": "Then another FG",
};
const NEED_TONE = { "run-out": "good", "two-minute": "warn", comeback: "info" };

// The score it takes to make up `short` points. Where no two-point try is
// offered a touchdown is worth 7.
function scoresFor(goal, short, kind) {
  const most = goal.tryChoice ? 8 : 7;
  if (short > 2 * most) return { text: "Three scores", kind: "comeback" };
  if (short > most) return { text: "Two scores", kind: "comeback" };
  return { text: short === 8 ? "Need TD + 2" : short > 3 ? "Need TD" : "Need FG", kind };
}

// What is needed off a try. The opening score is reckoned the same way.
function needLive(sit, s) {
  const goal = sit.goal || {};
  const margin = s.us - s.them;
  const kind = sit.category === "run-out" ? "two-minute" : sit.category;
  if (goal.kind === "score_half") {
    // Points scored and given up since the start, as evaluateSituation counts them.
    const from = sit.start || s;
    const short = Math.max(goal.targetPoints ?? 3, s.them - from.them) - (s.us - from.us);
    return short <= 0 ? { text: "Target met", kind: "run-out" } : scoresFor(goal, short, "two-minute");
  }
  const regime = clockRegime({ ...s, over: null }, sit.goal);
  if (margin > 0 || (s.quarter === 2 && regime.mode === "hurry")) return needNow(sit, s);
  // A tie doesn't clear these.
  if (goal.kind === "win" || goal.kind === "hold_lead") return scoresFor(goal, 1 - margin, kind);
  if (goal.tryChoice === false && margin < -7) return scoresFor(goal, -margin, kind);
  return needNow(sit, s);
}

export function needOf(game) {
  const s = game.sitGame.series;
  const live = s && Number.isFinite(s.us) && Number.isFinite(s.them) && !s.pendingTry;
  const need = live ? needLive(game.situation, s) : needNow(game.situation, s, !!game.pendingTwoPt);
  return { text: NEED[need.text] || String(need.text || ""), tone: NEED_TONE[need.kind] || "" };
}

const tierFor = (g) => (g >= 90 ? "dime" : g >= 80 ? "plus" : g >= 60 ? "even" : g >= 50 ? "minus" : "danger");
const left = (n) => Math.max(0, Math.min(3, n || 0));
const line = (t) => String(t || "").trim();

// What just happened between possessions.
function newsOf(game) {
  const out = [];
  const sp = game.specialResult;
  if (sp) {
    const kick = sp.kind === "fg";
    out.push({
      title: kick ? `${sp.dist}-yd field goal ${sp.good ? "good" : "missed"}` : "Punt",
      tone: kick ? (sp.good ? "good" : "bad") : "",
      lines: [line(sp.note)].filter(Boolean),
    });
  }
  const rec = game.recap;
  if (rec) {
    const onside = rec.kind === "onsideRecovered";
    const prev = rec.prevOver;
    const lines = [];
    if (prev && prev.note && !onside) lines.push(prev.kind === "safety" ? `${line(prev.note)} ${Math.abs(prev.points || 2)} points to ${game.situation.defense}.` : line(prev.note));
    if (rec.halftime) lines.push("Halftime. Both teams have 3 timeouts again.");
    if (rec.kickoff) lines.push(line(rec.kickoff.note));
    if (rec.opponentDrive) lines.push(line(rec.opponentDrive.note));
    out.push({ title: onside ? "Onside kick recovered" : "Between possessions", tone: onside ? "good" : "", lines: lines.filter(Boolean) });
  }
  return out;
}

// The score and the clock stay in the score bug.
export function situationOf(game, { compact = false } = {}) {
  const sit = game.situation;
  const sg = game.sitGame;
  const s = sg.series;
  const words = byId(sit.id);
  const news = newsOf(game);
  const brief = compact && !news.length;
  const opening = !brief && !news.length && !game.snaps.length && !(game.snapSeq > 1);
  const model = {
    compact: brief,
    name: words ? words.name : sit.title,
    event: words ? words.event : sit.game || "",
    need: needOf(game),
    timeouts: s ? { us: sit.offense, them: sit.defense, mine: left(s.timeouts), theirs: left(s.oppTimeouts) } : null,
    tempo: s ? (game.tempo ? "Hurry-up" : "Huddle") : "",
    news,
    intro: opening ? line(sit.brief) : "",
    grade: null,
    stats: [],
  };
  if (brief || !game.snaps.length) return model;
  const g = gameGrade(game);
  if (g !== null) model.grade = { text: g.toFixed(1), band: bandOf(g), tier: tierFor(g) };
  const st = game.stats;
  const stat = (label, value) => ({ label, value: String(value) });
  model.stats = [
    stat("C/Att", `${st.comp}/${st.att}`),
    stat("Yds", Math.round(st.yds) || 0),
    stat("TD", st.td),
    stat("INT", st.ints),
    stat("Rating", st.att ? passerRating(st).toFixed(1) : "–"),
  ];
  return model;
}
