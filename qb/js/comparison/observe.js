import { COVERAGES } from "../sim/defense.js";
import { ROUTES } from "../sim/routes.js";

// What one finished snap says about how the player plays quarterback. Every
// tendency is measured against what that snap offered, in two ways. A value
// only counts when the chance was there (null otherwise), so five snaps
// aren't judged on throws they never had. And where the snap itself shapes
// the answer, `expect` holds what a typical player would have done with it,
// so a call whose answer is the deep route, a late read or a tight window
// doesn't mark everyone who runs it (and a playbook full of such calls
// doesn't tilt the match).
//
//   depth      0..1: where his target sat between the shallowest and the
//              deepest route he could have thrown
//   tempo      when the ball came out against the drop's rhythm: 0 is the top
//              of the drop, 1 is where the pocket closes
//   sack       a dropback with the rush on him: 1 if he took the sack
//   checkdown  a throw with the checkdown back and someone else available:
//              1 if he took the checkdown
//   away       a dropback: 1 if he threw it away
//   risk       a throw: 1 if it was picked, went to the trap or into a tight window
//   hot        a blitz or a free rusher: 1 if the ball was out by the answer's time
//   cadence    a count he could vary: 1 if he used a hard count or a dummy call
//   checks     a snap at the line: 1 if he killed or audibled the call
//
// `expect` covers depth, tempo, checkdown, away, risk and hot; the rest are
// measured against one middle value each (traits.js).
//
// `air` (air yards), `time` (seconds from the snap to the release or the sack)
// and `late` (seconds after the top of the drop) are the plain numbers behind
// depth and tempo, kept for display.

// A window tighter than this at the release is a risky throw.
const TIGHT_WINDOW = 0.4;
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
// The typical player the snap is measured against (see `blend`).
const ON_THE_ANSWER = 0.5;
const TYPICAL_TEMPO = 0.42;
// How often a dropback is thrown away with a clean pocket, and with the rush on him.
const AWAY_CLEAN = 0.015;
const AWAY_RUSHED = 0.12;
// The checkdown's draw against the other men on offer (1 = an even share).
const CHECKDOWN_LEAN = 0.75;
// How far apart players' release times are, in tempo units.
const TEMPO_SPREAD = 0.35;
// The share of throws that turn out risky, by how open the answer key found
// the target at his best moment ([openness, share], measured over scripted
// play); for a man outside the progression; and for a play changed at the
// line, which has no answer key.
const DANGER_BY_OPENNESS = [[0, 1], [0.3, 0.7], [0.5, 0.35], [0.7, 0.2], [0.9, 0.13], [1.1, 0.06], [1.3, 0.03]];
const DANGER_OUTSIDE = 0.05;
const DANGER_UNKNOWN = 0.2;
// The longest throw the display will credit: a lob led far past a go route
// can be aimed well beyond what anyone throws.
const MAX_AIR_YARDS = 55;

export function observeSnap(state) {
  const r = state.result;
  const ti = state.throwInfo || null;
  const obs = { kind: "other", depth: null, air: null, tempo: null, time: null, late: null, sack: null, checkdown: null, away: null, risk: null, hot: null, cadence: null, checks: null, expect: {} };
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
  const midThrow = sacked && state.throwQueue ? state.throwQueue.t0 : null;

  const key = answerKey(state);
  const best = key && key.reads.length ? key.reads[0] : null;
  const width = state.knobs.rhythmWidth;
  const decisionT = midThrow ?? (sacked ? r.t : (ti.commandT ?? ti.t));
  obs.time = round(sacked ? r.t : ti.t, 2);
  let tempoOf = null;
  if (state.beats && state.beats.length) {
    const window = state.lastBeat - state.beats[0] + POCKET_CLOSES;
    tempoOf = (t) => clamp((t - state.beats[0]) / window, TEMPO_MIN, TEMPO_MAX);
    obs.late = round(decisionT - state.beats[0], 2);
    obs.tempo = round(tempoOf(decisionT), 3);
    obs.expect.tempo = round(best ? blend(tempoOf(best.idealT), TYPICAL_TEMPO) : TYPICAL_TEMPO, 3);
  }

  const rushed = sacked || (ti && (ti.pressure !== "clean" || ti.hit));
  obs.away = obs.kind === "away" ? 1 : 0;
  obs.expect.away = rushed ? AWAY_RUSHED : AWAY_CLEAN;
  if (rushed && midThrow === null) obs.sack = sacked ? 1 : 0;

  // Against a blitz or a free rusher, the ball has to be out by the answer's
  // time (or the top of the drop, if that's later). How likely that is for a
  // typical player depends on how early that deadline falls in the drop.
  const call = COVERAGES[state.coverageKey];
  if (tempoOf && midThrow === null && ((call && call.pressure) || state.hotFree)) {
    const deadline = Math.max(state.beats[0], best ? best.idealT : 0) + width;
    obs.hot = targeted && decisionT <= deadline ? 1 : 0;
    obs.expect.hot = round(clamp(chanceBelow((tempoOf(deadline) - obs.expect.tempo) / TEMPO_SPREAD), 0.1, 0.9), 3);
  }
  if (!targeted) return obs;

  const options = offered(state, ti, key);
  const target = options.find((o) => o.id === ti.targetId);
  const bestOption = best ? options.find((o) => o.id === best.id) : null;
  const typical = (value) => {
    const all = options.reduce((a, o) => a + value(o), 0) / options.length;
    return bestOption ? blend(value(bestOption), all) : all;
  };
  if (ti.aim) obs.air = round(Math.min(ti.aim.y - state.los, MAX_AIR_YARDS), 1);
  if (target && options.length > 1) {
    const depths = options.map((o) => o.depth);
    const lo = Math.min(...depths);
    const hi = Math.max(...depths);
    if (hi - lo >= MIN_DEPTH_SPREAD) {
      const place = (o) => (o.depth - lo) / (hi - lo);
      obs.depth = round(place(target), 3);
      obs.expect.depth = round(typical(place), 3);
    }
  }
  const back = options.find((o) => o.checkdown);
  if (back && options.length > 1) {
    obs.checkdown = back.id === ti.targetId ? 1 : 0;
    // Off the answer, the back is one of the other men on offer, and he
    // draws fewer throws than an even share.
    const others = (CHECKDOWN_LEAN * (1 - ON_THE_ANSWER)) / (options.length - 1);
    obs.expect.checkdown = round(bestOption === back ? ON_THE_ANSWER : others, 3);
  }

  const read = key ? key.reads.find((x) => x.id === ti.targetId) : null;
  const tight = target && target.open !== null && target.open < TIGHT_WINDOW;
  obs.risk = r.kind === "int" || (read && read.grade === "T") || tight ? 1 : 0;
  obs.expect.risk = key && options.length ? round(typical((o) => o.danger), 3) : DANGER_UNKNOWN;
  return obs;
}

// What a typical player does with a snap: about half the time he is on the
// answer key's read, otherwise on any of the routes on offer.
function blend(best, all) {
  return ON_THE_ANSWER * best + (1 - ON_THE_ANSWER) * all;
}

// The receivers he could have thrown to at the release: numbered reads and
// the checkdown back, with the depth their routes work at.
function offered(state, ti, key) {
  const snap = ti.readSnapshot || [];
  const out = [];
  for (const s of snap) {
    const p = state.byId[s.id];
    if (!p) continue;
    const back = p.pos === "RB" || p.pos === "FB";
    const checkdown = back && (!p.readNum || !!(p.route && p.route.check));
    if (!p.readNum && !checkdown && s.id !== ti.targetId) continue;
    out.push({ id: s.id, depth: routeDepth(p, state.los), checkdown, open: typeof s.open === "number" ? s.open : null, danger: dangerOf(key && key.reads.find((x) => x.id === s.id)) });
  }
  return out;
}

// How often a throw to this man turns out risky, from how open the answer
// key found him at his best moment (the trap always is).
function dangerOf(read) {
  if (!read) return DANGER_OUTSIDE;
  if (read.grade === "T") return 1;
  const open = read.openAtIdeal;
  const curve = DANGER_BY_OPENNESS;
  if (open <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    const [x0, y0] = curve[i - 1];
    const [x1, y1] = curve[i];
    if (open <= x1) return y0 + ((y1 - y0) * (open - x0)) / (x1 - x0);
  }
  return curve[curve.length - 1][1];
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

// The simulated answer applies only to the play as called (the same rule the
// grade uses).
function answerKey(state) {
  const changed = state.killed || state.audibled || state.maxProtect || state.busted || Object.keys(state.hotRoutes || {}).length;
  return state.analysis && !changed ? state.analysis : null;
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function round(v, d) {
  const k = 10 ** d;
  return Math.round(v * k) / k;
}
