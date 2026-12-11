import { createSnap, command, step, readyToSnap, DT } from "../../qb/js/sim/engine.js";
import { bookSetup } from "../../qb/js/sim/playbooks.js";
import { KNOBS } from "../../qb/js/sim/knobs.js";
import { createRng } from "../../qb/js/sim/rng.js";
import { clamp } from "../../qb/js/sim/geom.js";
import { GOAL_OPP } from "../../qb/js/sim/field.js";
import { playOf, slideOf, maxBlockers, tagOf, motionWho, runSide, TEMPOS } from "./call.js";
import { isRun, isDropback, installFor } from "./install.js";
import { applyLineup } from "./roster.js";
import { createQb, qbStep } from "./qb-ai.js";
import { runOutlook, rollRun, screenOutlook } from "./run-game.js";

// Turns a call and the defense's answer into a QB1 engine snap, and plays it
// with the simulated quarterback. Everything goes through the engine's own
// setup fields, commands and state; nothing in /qb changes.

// QB1's knobs, with defenders who finish more of the plays they get to (the
// simulated quarterback throws into windows a careful player wouldn't) and a
// rush that gets home a little sooner.
export const HC_KNOBS = { ...KNOBS, ballHawk: KNOBS.ballHawk * 1.3, rushTime: KNOBS.rushTime * 0.9 };

const LINE_TIME = 1.1; // seconds at the line before the snap, at least

// spec: { call, defense, sit: { down, togo, los, ballX }, seed, team, lineup, weather, throwSeed }
export function buildSnap(spec) {
  const { call, defense, sit } = spec;
  const inst = installFor(call.book);
  const play = playOf(call);
  const book = bookSetup(inst.id, { name: play.name, condensed: play.condensed });
  // The engine's shift mechanic runs only when the coach called a shift.
  book.mechanics = book.mechanics.filter((m) => m !== "shiftSystem" || call.motion === "shift");
  const mods = defense.mods || {};
  const knobs = { ...HC_KNOBS, defReact: HC_KNOBS.defReact * (mods.defReact || 1), rushTime: HC_KNOBS.rushTime * (mods.rushTime || 1), ballHawk: HC_KNOBS.ballHawk * (mods.ballHawk || 1) };
  const tempo = TEMPOS[call.tempo] || TEMPOS.normal;
  const state = createSnap({
    seed: spec.seed,
    knobs,
    los: sit.los,
    ballX: sit.ballX,
    dir: call.dir,
    down: sit.down,
    togo: sit.togo,
    formation: call.formation,
    concept: play.concept,
    kill: play.concept,
    coverage: defense.coverage,
    personnel: defense.personnel,
    slide: slideOf(call),
    runCredibility: defense.paBite ?? 0.5,
    weather: spec.weather || null,
    auto: true,
    book,
    throwSeed: spec.throwSeed,
    playClock: tempo.snapAt + 2.5,
  });
  state.hc = { call, play, defense, sit };
  if (spec.lineup && spec.team) applyLineup(state, spec.team, spec.lineup);
  // The called motion, not the engine's pick.
  const who = motionWho(call);
  const mover = who ? state.offense.find((p) => p.label === who.label) : null;
  state.motionMan = mover ? mover.id : null;
  state.motionType = mover ? call.motion : null;
  applyCall(state);
  return state;
}

// Protection and tag on the engine's players. Safe to call again: a motion
// that resets the formation re-deals the routes, so it runs again before the snap.
export function applyCall(state) {
  const { call, play } = state.hc;
  const byLabel = (label) => state.offense.find((p) => p.label === label);
  if (isDropback(play)) {
    if (call.protection === "max") {
      for (const s of maxBlockers(call)) {
        const p = byLabel(s.label);
        if (p && p.routeKey !== "block") command(state, { type: "protect", id: p.id });
      }
    }
    if (call.protection === "scat") {
      const rb = state.byRole.rb;
      if (rb && rb.routeKey === "checkdown") command(state, { type: "hotRoute", id: rb.id, route: "swing" });
    }
    const tag = tagOf(call);
    if (tag.route) {
      const p = byLabel(tag.label);
      if (p) {
        command(state, { type: "hotRoute", id: p.id, route: tag.route });
        // The tagged man is the first look; the concept follows.
        const rest = state.reads.filter((r) => r.id !== p.id);
        state.reads = [{ id: p.id, role: p.role }, ...rest].map((r, i) => ({ ...r, n: i + 1 }));
        for (const o of state.offense) o.readNum = state.reads.find((r) => r.id === o.id)?.n ?? null;
        state.hcAlert = p.id;
      }
    }
  }
  state.hc.routes = Object.fromEntries(state.offense.filter((p) => p.routeKey).map((p) => [p.label, p.routeKey]));
}

// One play, start to whistle. `tick()` advances one engine step; the page
// calls it at 60 Hz and the tests and the call grade loop it.
export function createPlay(spec, { qbSeed = 1, profile } = {}) {
  const state = buildSnap(spec);
  const ai = createQb(createRng(`${spec.seed}:qb:${qbSeed}`), profile);
  const runRng = createRng(`${spec.seed}:run:${qbSeed}`);
  const play = { state, ai, spec, result: null, run: null, snapped: false };
  play.tick = () => {
    const s = state;
    if (play.result) return true;
    if (s.phase === "dead") return finish(play, runRng);
    if (s.phase === "presnap") {
      if (!s.atLine) command(s, { type: "set" });
      if (readyToSnap(s) && s.t - s.atLineT >= LINE_TIME) {
        applyCall(s);
        command(s, { type: "snap" });
        play.snapped = true;
        afterSnap(s);
      }
    } else qbStep(ai, s);
    step(s, DT);
    if (s.phase === "yac" && s.hc.play.type === "screen" && s.catchKind === "complete") return finish(play, runRng);
    if (s.phase === "yac" && !play.rallied) afterCatch(play);
    if (s.phase === "dead") return finish(play, runRng);
    return false;
  };
  return play;
}

// Right after the snap: a back or tight end who blocks well holds his man
// longer, and a trick play's long fake pulls up safeties who are playing run.
function afterSnap(state) {
  for (const r of state.rushers) {
    const b = r.rush && r.rush.blockerId ? state.byId[r.rush.blockerId] : null;
    if (b && b.pos !== "OL" && b.hc && Number.isFinite(r.rush.winT)) r.rush.winT *= b.hc.block;
  }
  // The boot leaves the end on that side unblocked. An end who is playing
  // run chases the fake down the line; one who isn't stays home.
  if (state.drop.boot && state.bootSide) {
    const end = state.rushers.find((r) => r.pos === "EDGE" && Math.sign(r.x - state.ballX) === state.bootSide);
    if (end && end.rush) {
      const home = state.rng.chance(clamp(0.85 - 0.75 * (state.hc.defense.pRun ?? 0.5), 0.15, 0.8));
      end.rush.contain = home;
      end.rush.chaseFake = !home;
      state.containId = home ? end.id : null;
    }
  }
  // A linebacker who stepped up for the run fake doesn't add on to the rush
  // when his back stays in; he has to find the ball first.
  if (state.drop.fake) for (const d of state.defense) if (d.ai.paBite >= 0.4 && d.ai.assign.hug) d.ai.assign = { ...d.ai.assign, hug: false };
  if (state.hc.play.type === "trick") {
    const bite = clamp(((state.hc.defense.pRun ?? 0.5) - 0.3) * 1.7, 0, 1) * 1.6;
    for (const d of state.defense) if (d.pos === "S" && !d.rush && d.ai.assign.t === "zone") d.ai.paBite = bite;
  }
}

// The catch: the defense rallies to the ball. A receiver hit in stride
// downfield still runs a long way against QB1's pursuit, and a simulated
// quarterback who hits every crosser in stride would live on it.
const RALLY = 1.08;
function afterCatch(play) {
  const s = play.state;
  play.rallied = true;
  const c = s.byId[s.carrier];
  if (!c || c.side !== "O") return;
  for (const d of s.defense) d.attrs.speed *= RALLY;
  c.attrs.agility *= 0.5;
}

// The whistle. A handoff (a called run or an RPO give) is settled by HC1's
// run model instead of the engine's one formula.
function finish(play, runRng) {
  if (play.result) return true;
  const s = play.state;
  let r = s.result;
  if (!r) {
    // A screen caught: the run after the catch is HC1's.
    const outlook = screenOutlook(s, s.hc);
    const roll = rollRun(runRng, outlook, s.los);
    const catcher = s.byId[s.carrier];
    const yards = Math.max(roll.yards, Math.round(catcher.y - s.los) - 2);
    r = { kind: "complete", catcher: s.carrier, yards, td: s.los + yards >= GOAL_OPP, broke: roll.broke, t: s.t, timeToThrow: s.throwInfo ? s.throwInfo.t : null };
    play.screen = { outlook, roll: { ...roll, yards }, catchY: catcher.y - s.los };
  } else if (r.kind === "run") {
    const { call, defense, sit } = s.hc;
    const hcPlay = s.hc.play;
    const runType = hcPlay.runType || "insideZone";
    const side = isRun(hcPlay) ? runSide(call) : call.dir;
    const outlook = runOutlook(s, { runType, side, defense, sit });
    const roll = rollRun(runRng, outlook, s.los);
    r = { ...r, kind: "run", yards: roll.yards, td: roll.td, broke: roll.broke, note: null };
    play.run = { runType, side, outlook, roll };
  }
  play.result = r;
  // The engine's own result stays in state.result; the page films the rest.
  return true;
}

export function runToEnd(play, maxTicks = 3000) {
  for (let i = 0; i < maxTicks && !play.tick(); i++);
  return play.result;
}

// What counts as a win on this down: 40% of the distance on first, 60% on
// second, all of it on third and fourth.
export function needFor(sit) {
  return sit.down === 1 ? 0.4 * sit.togo : sit.down === 2 ? 0.6 * sit.togo : sit.togo;
}

export function gainOf(result) {
  return result.kind === "complete" || result.kind === "run" || result.kind === "scramble" ? result.yards : result.kind === "sack" ? result.yards : 0;
}

export function isSuccess(result, sit) {
  if (result.turnover || result.kind === "int") return false;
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
  const result = () => {
    while (!step());
    return { n, yards: t.yards / n, success: t.wins / n, sack: t.sacks / n, int: t.picks / n, comp: t.throws ? t.comps / t.throws : null };
  };
  return { step, result };
}

export function gradeCall(spec, n = 12) {
  return createGrader(spec, n).result();
}

