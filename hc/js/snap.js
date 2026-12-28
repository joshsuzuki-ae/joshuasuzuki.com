import { createSnap, command, step, readyToSnap, DT } from "../../qb/js/sim/engine.js";
import { FIELD_WIDTH } from "../../qb/js/sim/field.js";
import { clamp } from "../../qb/js/sim/geom.js";
import { hypot } from "../../qb/js/sim/math.js";
import { bookSetup } from "../../qb/js/sim/playbooks.js";
import { KNOBS } from "../../qb/js/sim/knobs.js";
import { createRng } from "../../qb/js/sim/rng.js";
import { gainOf, needsClockStop } from "../../qb/js/sim/series.js";
import { playOf, formDefOf, slideOf, engineProtection, tagOf, motionWho, runSide, TEMPOS } from "./call.js";
import { isCustomCall, customFormDef, customPlayDef } from "./custom.js";
import { isRun, isDropback, installFor } from "./install.js";
import { lineupTraits, noteLineup } from "./roster.js";
import { createQb, qbStep } from "./qb-ai.js";

// Turns a call and the defense's answer into a QB1 engine snap, and plays it
// with the simulated quarterback. Everything goes through the engine's own
// setup fields, commands and state; nothing in /qb changes.

const LINE_TIME = 1.1; // seconds at the line before the snap, at least
const MIN_FILM_SEP = 0.75; // yards: run-film visual body separation (< TACKLE_REACH = 1.0)

// Non-outcome-changing visual body separation for run film (run-film.js already
// settled the yardage and only animates players). Keeps the ball carrier on his
// exact path and never pushes his tackler past TACKLE_REACH.
export function separateRunFilm(state, film) {
  const rb = state.byRole && state.byRole.rb;
  const tacklerId = film && film.tackler;
  const all = [...state.offense, ...state.defense];
  for (let pass = 0; pass < 3; pass++) {
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i];
        const b = all[j];
        if (rb && tacklerId && ((a.id === rb.id && b.id === tacklerId) || (b.id === rb.id && a.id === tacklerId))) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = hypot(dx, dy);
        if (dist >= MIN_FILM_SEP) continue;
        const push = (MIN_FILM_SEP - dist) * 0.65;
        const ux = dist > 1e-4 ? dx / dist : a.id < b.id ? 1 : -1;
        const uy = dist > 1e-4 ? dy / dist : 0;
        const aFixed = rb && a.id === rb.id;
        const bFixed = rb && b.id === rb.id;
        const wa = aFixed ? 0 : bFixed ? 1 : 0.5;
        const wb = 1 - wa;
        if (wa > 0) {
          a.x = clamp(a.x - ux * push * wa, 1, FIELD_WIDTH - 1);
          a.y -= uy * push * wa;
        }
        if (wb > 0) {
          b.x = clamp(b.x + ux * push * wb, 1, FIELD_WIDTH - 1);
          b.y += uy * push * wb;
        }
      }
    }
  }
}

function captureMotionDefense(state, peakMap = null) {
  const def = {};
  let L = 0;
  let R = 0;
  for (const d of state.defense) {
    def[d.id] = {
      role: d.role,
      pos: d.pos,
      x: d.x,
      y: d.y,
      assign: d.ai && d.ai.assign ? { t: d.ai.assign.t, targetId: d.ai.assign.targetId || null } : null,
      peakDist: peakMap ? peakMap.get(d.id) || 0 : 0,
    };
    if (d.pos !== "DL" && d.pos !== "EDGE") {
      if (d.x < state.ballX) L += 1;
      else R += 1;
    }
  }
  return { source: "drawn", strong: state.numbering ? state.numbering.strong : 1, def, defSides: { L, R } };
}

// spec: { call, defense, sit: { down, togo, los, ballX }, seed, team, lineup, weather, throwSeed }
export function buildSnap(spec) {
  const { call, defense, sit } = spec;
  const inst = installFor(call.book);
  const play = playOf(call);
  const book = bookSetup(inst.id, { name: play.name, condensed: play.condensed });
  const mods = defense.mods || {};
  // The engine's own knobs, as this defense plays the snap (what it has seen, what it expects).
  const knobs = { ...KNOBS, defReact: KNOBS.defReact * (mods.defReact || 1), rushTime: KNOBS.rushTime * (mods.rushTime || 1), ballHawk: KNOBS.ballHawk * (mods.ballHawk || 1) };
  const tempo = TEMPOS[call.tempo] || TEMPOS.normal;
  const custom = isCustomCall(call);
  const formDef = formDefOf(call);
  const who = motionWho(call);
  const dropback = isDropback(play);
  const run = isRun(play);
  const isTwoPt = !!(sit && sit.isTwoPt);
  const series =
    spec.series ||
    (sit && sit.quarter != null && sit.clock != null
      ? { quarter: sit.quarter, clock: sit.clock, us: sit.us ?? sit.margin ?? 0, them: sit.them ?? 0, over: false }
      : null);
  const goal = spec.goal ?? (spec.series && typeof spec.series.goal === "object" ? spec.series.goal : null);
  const tag = !custom && dropback ? tagOf(call) : null;
  const state = createSnap({
    seed: spec.seed,
    knobs,
    los: sit.los,
    ballX: sit.ballX,
    dir: call.dir,
    down: sit.down,
    togo: sit.togo,
    formation: call.formation,
    alignment: custom ? customFormDef(call) : undefined,
    concept: play.concept,
    kill: play.concept,
    customPlay: custom ? customPlayDef(call) : undefined,
    coverage: defense.coverage,
    personnel: defense.personnel,
    slide: slideOf(call),
    // On a pass the defense plays the fake by how hard it bites (the linebackers, the rush, and on a trick
    // play the safeties and deep corners are the engine's, by this read); a handoff and a screen run into
    // what it expects.
    runCredibility: run || play.type === "screen" ? defense.pRun ?? 0.5 : defense.paBite ?? 0.5,
    runType: play.runType || undefined,
    runSide: run ? runSide(call) : call.dir,
    runKey: (defense.mods && defense.mods.runKey) || 0,
    weather: spec.weather || null,
    auto: true,
    book,
    throwSeed: spec.throwSeed,
    playClock: Math.max(tempo.snapAt + 2.5, who && call.motion !== "jet" ? (call.motion === "orbit" ? 8.0 : call.motion === "shift" ? 7.5 : 7.0) : 0),
    tellAtSpawn: true,
    stopClock: !run && !isTwoPt && needsClockStop(series, goal),
    // The call's own motion, protection and tag, and the men on the field.
    motion: who ? { type: call.motion, role: who.role } : null,
    protection: dropback ? engineProtection(call) : undefined,
    tag: tag && tag.route ? { role: tag.role, route: tag.route } : undefined,
    lineup: spec.lineup && spec.team ? lineupTraits(spec.team, spec.lineup, formDef) : undefined,
  });
  state.hc = { call, play, defense, sit, preMotion: captureMotionDefense(state, null), postMotion: null };
  if (spec.lineup && spec.team) noteLineup(state, spec.team, spec.lineup);
  applyCall(state);
  return state;
}

// What each man ran, for the energy bill. Called again before the snap: a
// motion that resets the formation re-deals the routes.
export function applyCall(state) {
  state.hc.routes = Object.fromEntries(state.offense.filter((p) => p.routeKey).map((p) => [p.label, p.routeKey]));
}

// One play, start to whistle. `tick()` advances one engine step; the page
// calls it at 60 Hz and the tests and the call grade loop it.
export function createPlay(spec, { qbSeed = 1, profile } = {}) {
  const state = buildSnap(spec);
  const ai = createQb(createRng(`${spec.seed}:qb:${qbSeed}`), profile);
  const play = { state, ai, spec, result: null, run: null, snapped: false };
  const motionPeak = new Map();
  const sampleMotionPeak = (s) => {
    if (!s.hc || !s.hc.preMotion) return;
    for (const d of s.defense) {
      const p0 = s.hc.preMotion.def[d.id];
      if (!p0) continue;
      const dist = hypot(d.x - p0.x, d.y - p0.y);
      if (dist > (motionPeak.get(d.id) || 0)) motionPeak.set(d.id, dist);
    }
  };
  play.tick = () => {
    const s = state;
    if (play.result) return true;
    if (s.phase === "dead") return finish(play);
    if (s.phase === "presnap") {
      if (!s.atLine) command(s, { type: "set" });
      if (readyToSnap(s) && s.t - s.atLineT >= LINE_TIME) {
        if (s.motion) {
          sampleMotionPeak(s);
          s.hc.postMotion = captureMotionDefense(s, motionPeak);
        }
        applyCall(s);
        command(s, { type: "snap" });
        play.snapped = true;
      }
    } else {
      qbStep(ai, s);
    }
    const wasPresnap = s.phase === "presnap";
    const wasMotion = !!s.motion;
    const preStepSnap = wasPresnap && !wasMotion ? captureMotionDefense(s, null) : null;
    step(s, DT);
    if (!wasMotion && s.motion && preStepSnap) {
      s.hc.preMotion = preStepSnap;
      motionPeak.clear();
    }
    if (s.phase === "presnap" && s.motion) sampleMotionPeak(s);
    if (s.phase === "dead") return finish(play);
    return false;
  };
  return play;
}

// The whistle. A handoff (a called run or an RPO give) is settled by the
// engine's run game (state.run).
function finish(play) {
  if (play.result) return true;
  const s = play.state;
  let r = s.result;
  if (r.kind === "run" && s.run) {
    r = { ...r, note: null };
    play.run = s.run;
  }
  play.result = r;
  return true;
}

export function runToEnd(play, maxTicks = 3000) {
  for (let i = 0; i < maxTicks && !play.tick(); i++);
  return play.result;
}

// What counts as a win on this down: 40% of the distance on first, 60% on
// second, all of it on third and fourth (and full conversion on a 2-pt try).
export function needFor(sit) {
  if (sit.isTwoPt) return sit.togo;
  return sit.down === 1 ? 0.4 * sit.togo : sit.down === 2 ? 0.6 * sit.togo : sit.togo;
}

export function isSuccess(result, sit) {
  if (result.turnover || result.kind === "int") return false;
  if (sit.isTwoPt) return !!result.td || gainOf(result) >= sit.togo;
  return !!result.td || gainOf(result) >= needFor(sit) - 0.05;
}

// The call's odds against this defense: the same snap replayed with
// different quarterback and catch dice. `step()` plays one more and returns
// true when all are in, so the page can spread them over frames.
export function createGrader(spec, n = 12) {
  const sit = spec.sit;
  const t = { yards: 0, wins: 0, sacks: 0, picks: 0, comps: 0, throws: 0 };
  let i = 0;
  const step = () => {
    if (i >= n) return true;
    i += 1;
    const play = createPlay({ ...spec, throwSeed: i }, { qbSeed: 100 + i });
    const r = runToEnd(play);
    t.yards += r.kind === "int" ? -15 : gainOf(r);
    if (isSuccess(r, sit)) t.wins += 1;
    if (r.kind === "sack") t.sacks += 1;
    if (r.kind === "int") t.picks += 1;
    if (play.state.throwInfo && !play.state.throwInfo.throwaway) {
      t.throws += 1;
      if (r.kind === "complete") t.comps += 1;
    }
    return i >= n;
  };
  const done = () => i >= n;
  const progress = () => ({ done: i, total: n });
  const result = () => {
    while (!step());
    return { n, yards: t.yards / n, success: t.wins / n, sack: t.sacks / n, int: t.picks / n, comp: t.throws ? t.comps / t.throws : null };
  };
  return { step, done, progress, result };
}

export function gradeCall(spec, n = 12) {
  return createGrader(spec, n).result();
}

export { gainOf };
