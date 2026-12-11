import { COVERAGES } from "../sim/defense.js";
import { ROUTES } from "../sim/routes.js";

// What one finished snap says about how the player plays quarterback. Every
// tendency is measured against what that snap offered: a value only counts
// when the chance was there (null otherwise), so five snaps aren't judged on
// throws they never had.
//
//   depth      0..1: where his target sat between the shallowest and the
//              deepest route he could have thrown
//   tempo      when the ball came out against the drop's rhythm: 0 is the top
//              of the drop, 1 is where the pocket closes
//   sack       a dropback with the rush on him: 1 if he took the sack
//   checkdown  a throw with the checkdown back available: 1 if he took it
//   away       a dropback: 1 if he threw it away
//   risk       a throw: 1 if it was picked, went to the trap or into a tight window
//   hot        a blitz or a free rusher: 1 if the ball came out hot
//   cadence    a count he could vary: 1 if he used a hard count or a dummy call
//   checks     a snap at the line: 1 if he killed or audibled the call
//
// `air` (air yards), `time` (seconds from the snap to the release or the sack)
// and `late` (seconds after the top of the drop) are the plain numbers behind
// depth and tempo, kept for display.

export const OBSERVATION_VERSION = 1;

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
// The longest throw the display will credit: a lob led far past a go route
// can be aimed well beyond what anyone throws.
const MAX_AIR_YARDS = 55;

export function observeSnap(state) {
  const r = state.result;
  const ti = state.throwInfo || null;
  const obs = { kind: "other", depth: null, air: null, tempo: null, time: null, late: null, sack: null, checkdown: null, away: null, risk: null, hot: null, cadence: null, checks: null };
  if (!r || r.kind === "delay") return obs;

  obs.cadence = state.silent ? null : state.hardCounts > 0 || state.dummies > 0 ? 1 : 0;
  obs.checks = state.killed || state.audibled ? 1 : 0;

  const sacked = r.kind === "sack";
  const targeted = !!(ti && !ti.throwaway && ti.targetId);
  if (!sacked && !ti) return obs;
  obs.kind = sacked ? "sack" : targeted ? "throw" : "away";

  const decisionT = sacked ? r.t : (ti.commandT ?? ti.t);
  obs.time = round(sacked ? r.t : ti.t, 2);
  if (state.beats && state.beats.length) {
    obs.late = round(decisionT - state.beats[0], 2);
    obs.tempo = round(clamp(obs.late / (state.lastBeat - state.beats[0] + POCKET_CLOSES), TEMPO_MIN, TEMPO_MAX), 3);
  }

  obs.away = obs.kind === "away" ? 1 : 0;
  const rushed = sacked || (ti && (ti.pressure !== "clean" || ti.hit));
  if (rushed) obs.sack = sacked ? 1 : 0;

  const call = COVERAGES[state.coverageKey];
  if ((call && call.pressure) || state.hotFree) {
    const quick = state.beats ? decisionT <= state.beats[0] + state.knobs.rhythmWidth : false;
    obs.hot = targeted && (ti.targetId === state.hotId || quick) ? 1 : 0;
  }
  if (!targeted) return obs;

  const options = offered(state, ti);
  const target = options.find((o) => o.id === ti.targetId);
  if (ti.aim) obs.air = round(Math.min(ti.aim.y - state.los, MAX_AIR_YARDS), 1);
  if (target && options.length > 1) {
    const depths = options.map((o) => o.depth);
    const lo = Math.min(...depths);
    const hi = Math.max(...depths);
    if (hi - lo >= MIN_DEPTH_SPREAD) obs.depth = round((target.depth - lo) / (hi - lo), 3);
  }
  const back = options.find((o) => o.checkdown);
  if (back) obs.checkdown = back.id === ti.targetId ? 1 : 0;

  const key = answerKey(state);
  const read = key ? key.reads.find((x) => x.id === ti.targetId) : null;
  const tight = target && target.open !== null && target.open < TIGHT_WINDOW;
  obs.risk = r.kind === "int" || (read && read.grade === "T") || tight ? 1 : 0;
  return obs;
}

// The receivers he could have thrown to at the release: numbered reads and
// the checkdown back, with the depth their routes work at.
function offered(state, ti) {
  const snap = ti.readSnapshot || [];
  const out = [];
  for (const s of snap) {
    const p = state.byId[s.id];
    if (!p) continue;
    const back = p.pos === "RB" || p.pos === "FB";
    const checkdown = back && (!p.readNum || !!(p.route && p.route.check));
    if (!p.readNum && !checkdown && s.id !== ti.targetId) continue;
    out.push({ id: s.id, depth: routeDepth(p, state.los), checkdown, open: typeof s.open === "number" ? s.open : null });
  }
  return out;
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
