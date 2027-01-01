import { COVERAGES } from "../sim/defense.js";
import { ROUTES } from "../sim/routes.js";
import { filmRead } from "../sim/grading.js";
import { keyAnswers } from "../sim/key-answer.js";
import { heldForRide } from "../sim/read-ladder.js";
import { downAt, beatenPress } from "../sim/key-clock.js";

// What one finished snap says about how the player plays quarterback. Every
// tendency is measured against what that snap offered, in two ways.
//
// A value only counts when the chance was there (null otherwise), so five
// snaps aren't judged on throws they never had.
//
// And every choice is set against `expect`: what that same snap asks of a
// quarterback with no leanings at all. He is on the answer key's read, on its
// time, as often as he is good; the rest of the time he takes any of the
// other men on offer, each at his own time (give or take what anyone's
// timing gives or takes). So the expectation depends on which kind of throw
// it was:
//
//   the answer key's read   what that read is: its depth, its time, whether
//                           it's the checkdown. Throwing the read the snap
//                           was built for, on time, leans nowhere on any
//                           habit: it is never deep, quick, a checkdown
//                           habit, a risk, or a knack for beating the rush.
//                           It counts in his efficiency instead.
//   any other man           the average of the other men on offer.
//   a play changed at the   the average of every man on offer (there is no
//   line                    answer key for it).
//
// "On time" is the window the grade gives full timing credit for, around the
// man's own best moment (the standard one: a playbook that grades timing
// more tightly is still judged by it here). Inside it the ball is neither
// early nor late; only the part outside it counts.
//
// Nothing in that is fitted to the simulation: it comes from the snap's own
// options and answer key, so a playbook (or a new build of the sim) whose
// answers run deep, late or tight moves the expectation along with it.
//
//   depth      0..1: where his target sat between the shallowest and the
//              deepest route he could have thrown
//   tempo      when the ball came out against the drop's rhythm: 0 is the top
//              of the drop, 1 is where the pocket closes
//   sack       a dropback with the rush on him: 1 if he took the sack (one
//              that got home before the answer's window closed isn't his)
//   checkdown  a throw with the checkdown back and someone else available:
//              1 if he took the checkdown
//   away       a dropback: 1 if he threw it away
//   risk       a throw: 1 if it was picked, went to the trap or to a man the
//              card calls covered (never the answer's read thrown on time)
//   hot        a blitz or a free rusher: 1 if the ball was out by the answer's time
//   cadence    a count he could vary: 1 if he used a hard count or a dummy call
//   checks     a snap at the line: 1 if he killed or audibled the call
//
// `expect` covers depth, tempo, checkdown, risk, hot and away (and sacks on a
// right read); otherwise sacks, hard counts and kills are measured against
// one middle value each (traits.js).
//
// `vary` is how much each of depth and tempo could have differed on this snap
// by luck alone (a variance), which is what lets a profile tell a habit from
// noise.
//
// Kept for display: `air` (air yards), `time` (seconds from the snap to the
// release or the sack), `off` (seconds after the man's own best moment) and
// `right` (1 if it was the answer's read on time).

// A throw to a covered man is a risky throw, and "covered" is the card's word
// for him (grading.js), so the end of a Daily never counts as risky a throw
// its own card called tight, and a re-set of the card's bands moves this
// count with it. A man in the card's film room has that row's word: the man
// thrown to is named there from the key's own catch rate for that throw and
// held to the card's verdict, the others from the picture at their depth.
// Anyone else (a back outside the progression, a snap with no card) has the
// picture's word at his depth.
function isCovered(film, s) {
  const row = film ? film.find((r) => r.id === s.id) : null;
  if (row) return row.word === "covered";
  return typeof s.open === "number" && filmRead(s.open, s.depth).word === "covered";
}
// The deepest and shallowest routes must differ by this much for a throw's
// depth to be a choice.
const MIN_DEPTH_SPREAD = 5;
// How far a route gets before the ball usually arrives, by depth class.
const DEPTH_CAP = { short: 7, mid: 18, deep: 24 };
// Past the last hitch by this much, the pocket closes.
const POCKET_CLOSES = 0.6;
// One very early or very late snap can't swing the tempo on its own.
const TEMPO_MIN = -0.5;
const TEMPO_MAX = 1.6;
// The grade calls a throw on time from this long before a man's best moment
// until the rhythm window after it (sim/grading.js).
const ON_TIME_EARLY = 0.4;
// Judgments about players, which no snap can supply. People press a little
// after a man's best moment, give or take (seconds): that sets how likely a
// throw is to beat a blitz's deadline, and how much one snap's timing can
// differ by luck. And they throw the ball away rarely from a clean pocket,
// more often with the rush on them.
const TYPICAL_LATE = 0.1;
const TIMING_SCATTER = 0.25;
const AWAY_CLEAN = 0.015;
const AWAY_RUSHED = 0.12;
// The longest throw the display will credit: a lob led far past a go route
// can be aimed well beyond what anyone throws.
const MAX_AIR_YARDS = 55;

// `grade` is the snap's grade, when the caller has it: on a snap with no
// answer key (a play changed at the line), the grade's right decision on time
// stands in for "the answer's read on time".
export function observeSnap(state, grade = null) {
  const r = state.result;
  const ti = state.throwInfo || null;
  const obs = { kind: "other", depth: null, air: null, tempo: null, time: null, off: null, right: null, sack: null, checkdown: null, away: null, risk: null, hot: null, cadence: null, checks: null, expect: {}, vary: {} };
  if (!r || r.kind === "delay") return obs;

  obs.cadence = state.silent ? null : state.hardCounts > 0 || state.dummies > 0 ? 1 : 0;
  obs.checks = state.killed || state.audibled ? 1 : 0;

  const sacked = r.kind === "sack";
  const targeted = !!(ti && !ti.throwaway && ti.targetId);
  if (!sacked && !ti) return obs;
  obs.kind = sacked ? "sack" : targeted ? "throw" : "away";
  // Sacked with the throw already called (he was turning to his man): he
  // made his decision in time, so it says when he decides but not that he
  // holds the ball.
  const midThrow = sacked ? beatenPress(state) : null;

  const key = answerKey(state);
  // The key's answers (key-answer.js: one, or two on a key made at the line
  // that another read beats, and there not always its first read), and the
  // one the card leads with.
  const answers = key ? keyAnswers(key, { atTheLine: !!state.keyUnderCalls }) : [];
  const isAnswer = (id) => answers.some((a) => a.id === id);
  const best = key ? answers[0] || key.reads[0] : null;
  const men = offered(state, ti, key, grade && typeof grade === "object" && Array.isArray(grade.film) ? grade.film : null);
  const targetId = targeted ? ti.targetId : midThrow ? midThrow.id : null;
  const marks = grade && typeof grade === "object" && grade.checks ? grade.checks : null;
  // A screen thrown past the line with blockers out (sim/screen-rules.js) is
  // never the right throw, flag or no flag, and one plainly a foul is risky.
  const foul = targeted && ti.screen && ti.screen.zone !== "legal" ? ti.screen : null;
  const credited = !key && targeted && !foul && !!marks && marks.decision === "right" && marks.timing === "on";
  // What a quarterback with no leanings does with this throw (see the top).
  const onAnswer = (!!best && (targetId === best.id || isAnswer(targetId))) || credited;
  const others = best ? men.filter((o) => o.id !== best.id && !isAnswer(o.id)) : men;
  const expected = (value, ofBest) => {
    if (onAnswer) return ofBest;
    return others.length ? others.reduce((sum, o) => sum + value(o), 0) / others.length : null;
  };
  const spreadOf = (value) => {
    if (onAnswer || others.length < 2) return 0;
    const mean = others.reduce((sum, o) => sum + value(o), 0) / others.length;
    return others.reduce((sum, o) => sum + (value(o) - mean) ** 2, 0) / others.length;
  };

  const width = onTimeWindow(state);
  const decisionT = midThrow ? midThrow.t0 : sacked ? downAt(state) : (ti.commandT ?? ti.t);
  obs.time = round(sacked ? downAt(state) : ti.t, 2);
  const beats = state.beats && state.beats.length ? state.beats : null;
  const window = beats ? state.lastBeat - beats[0] + POCKET_CLOSES : 1;
  const tempoOf = (t) => clamp((t - beats[0]) / window, TEMPO_MIN, TEMPO_MAX);
  // His own moment: the man's best one by the answer key; the answer's when
  // nobody was picked (a sack, a throwaway); with no answer key, the nearest
  // of the drop's beats. `over` is how far outside the on-time window he was.
  const man = targetId ? men.find((o) => o.id === targetId) : null;
  const keyed = key ? key.reads.find((x) => x.id === targetId) : null;
  let moment = null;
  if (keyed) moment = keyed.idealT;
  else if (key && targetId) moment = state.lastBeat ?? null;
  else if (best) moment = best.idealT;
  else if (beats) moment = beats.reduce((near, b) => (Math.abs(decisionT - b) < Math.abs(decisionT - near) ? b : near), beats[0]);
  // A press held for the ride leaves when one on his moment does.
  const rode = !!keyed && heldForRide(state, keyed, decisionT);
  const gap = moment === null ? null : rode ? 0 : decisionT - moment;
  const over = gap === null || credited ? 0 : gap > width ? gap - width : gap < -ON_TIME_EARLY ? gap + ON_TIME_EARLY : 0;
  const right = onAnswer && targeted && over === 0 && !foul;
  if (key || marks) obs.right = right ? 1 : 0;
  if (beats && moment !== null) {
    obs.off = round(gap, 2);
    obs.tempo = round(tempoOf(moment + over), 3);
    // Off the answer, the other men's moments are the mark: taking a man who
    // comes open later is holding the ball too.
    const mark = tempoOf(moment);
    obs.expect.tempo = round((targetId && key && !onAnswer ? expected((o) => tempoOf(o.time ?? state.lastBeat), mark) : null) ?? mark, 3);
    obs.vary.tempo = round((TIMING_SCATTER / window) ** 2 + (targetId && key ? spreadOf((o) => tempoOf(o.time ?? state.lastBeat)) : 0), 4);
  }

  const rushed = sacked || (ti && (ti.pressure !== "clean" || ti.hit));
  obs.away = obs.kind === "away" ? 1 : 0;
  obs.expect.away = right ? 0 : rushed ? AWAY_RUSHED : AWAY_CLEAN;
  // A sack that got home before the answer's window closed wasn't his to avoid.
  const beaten = sacked && best && downAt(state) <= best.idealT + width;
  if (rushed && !midThrow && !beaten) {
    obs.sack = sacked ? 1 : 0;
    // The right read on time with the rush on him is what the snap asked for, not a knack for escaping.
    if (right) obs.expect.sack = 0;
  }

  // Against a blitz or a free rusher the ball has to be out by the answer's
  // time (or the top of the drop, if that's later). How likely that is
  // depends on the man: the answer nearly always makes it, a man whose own
  // time comes later doesn't. With nobody picked (a sack, a throwaway) the
  // answer is the mark; with no answer key, a throw on any of the beats.
  const call = COVERAGES[state.coverageKey];
  if (beats && !midThrow && ((call && call.pressure) || state.hotFree)) {
    const deadline = Math.max(beats[0], best ? best.idealT : 0) + width;
    obs.hot = targeted && decisionT <= deadline ? 1 : 0;
    const inTime = (t) => chanceBelow((deadline - t - TYPICAL_LATE) / TIMING_SCATTER);
    const mark = best ? inTime(best.idealT) : beats.reduce((sum, b) => sum + inTime(b), 0) / beats.length;
    obs.expect.hot = right ? 1 : round((targeted && key ? expected((o) => inTime(o.time ?? state.lastBeat), mark) : null) ?? mark, 3);
  }
  if (!targeted) return obs;

  if (ti.aim) obs.air = round(Math.min(ti.aim.y - state.los, MAX_AIR_YARDS), 1);
  if (man && men.length > 1) {
    const depths = men.map((o) => o.depth);
    const lo = Math.min(...depths);
    const hi = Math.max(...depths);
    if (hi - lo >= MIN_DEPTH_SPREAD) {
      const place = (o) => (o.depth - lo) / (hi - lo);
      obs.depth = round(place(man), 3);
      obs.expect.depth = round(expected(place, place(man)), 3);
      obs.vary.depth = round(spreadOf(place), 4);
    }
  }
  const back = men.find((o) => o.checkdown);
  if (back && men.length > 1) {
    obs.checkdown = back.id === ti.targetId ? 1 : 0;
    obs.expect.checkdown = round(expected((o) => (o === back ? 1 : 0), obs.checkdown), 3);
  }

  // The answer's read on time is what the snap asked for, so it is never a
  // risky throw, whatever came of it. Thrown outside its window it can be.
  const intoCoverage = !!man && man.covered;
  obs.risk = !right && (r.kind === "int" || (keyed && keyed.grade === "T") || intoCoverage || (foul && foul.zone === "clear")) ? 1 : 0;
  obs.expect.risk = onAnswer ? 0 : round(expected((o) => o.danger, 0) ?? obs.risk, 3);
  return obs;
}

// The men he could have thrown to at the release: numbered reads and the
// checkdown back. Each carries the depth his route works at, when the answer
// key had him at his best (a man outside the progression has no such time),
// and how likely a throw to him then was to be a risky one. `film` is the
// card's film room (the grade's), when the caller has it.
function offered(state, ti, key, film = null) {
  const snap = (ti && ti.readSnapshot) || [];
  const out = [];
  for (const s of snap) {
    const p = state.byId[s.id];
    if (!p) continue;
    const back = p.pos === "RB" || p.pos === "FB";
    const checkdown = back && (!p.readNum || !!(p.route && p.route.check));
    if (!p.readNum && !checkdown && s.id !== ti.targetId) continue;
    const read = key ? key.reads.find((x) => x.id === s.id) : null;
    const covered = isCovered(film, s);
    out.push({ id: s.id, depth: routeDepth(p, state.los), checkdown, covered, time: read ? read.idealT : null, danger: dangerOf(read, covered) });
  }
  return out;
}

// How likely a throw to this man is to be a risky one, as things stood when
// the ball left: the trap always is, and so is a man the card calls covered;
// any other is as risky as the answer key found him (how often he was picked).
function dangerOf(read, covered) {
  if (read && read.grade === "T") return 1;
  if (covered) return 1;
  return read ? clamp(read.int || 0, 0, 1) : 0;
}

// Roughly the share of a bell curve below z.
function chanceBelow(z) {
  return 1 / (1 + Math.exp(-1.7 * z));
}

function routeDepth(p, los) {
  const route = p.route;
  const def = ROUTES[(route && route.key) || p.routeKey];
  const cls = (route && route.depth) || (def && def.depth) || "short";
  const cap = DEPTH_CAP[cls] ?? DEPTH_CAP.short;
  let last = null;
  if (route && route.pts && route.pts.length) last = route.pts[route.pts.length - 1].y - los;
  else if (def && def.pts.length) last = def.pts[def.pts.length - 1].d;
  return last === null ? cap : Math.max(0, Math.min(last, cap));
}

// How long after a man's best moment the ball is still on time: the game's
// standard rhythm window. A playbook that grades timing more tightly doesn't
// make its players look slower or less efficient than the same throws would
// in another.
function onTimeWindow(state) {
  const standard = state.setup && state.setup.knobs ? state.setup.knobs.rhythmWidth : null;
  return Number.isFinite(standard) ? standard : state.knobs.rhythmWidth;
}

// The simulated answer applies only to the play as called (the same rule the
// grade uses), and only if it found a read to rank.
function answerKey(state) {
  const changed = state.killed || state.audibled || state.maxProtect || state.busted || Object.keys(state.hotRoutes || {}).length;
  const key = state.analysis;
  return key && !changed && key.reads && key.reads.length ? key : null;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function round(v, d) {
  const k = 10 ** d;
  return Math.round(v * k) / k;
}
