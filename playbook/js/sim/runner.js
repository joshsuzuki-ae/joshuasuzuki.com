// Hands-off 11-on-11 Sandbox Simulation Runner for Playbook Designer.
// Reuses qb/js/sim/ coverage, rush, ball flight, defense alignment, and player
// kinematics directly without modifying any file in qb/js/sim/.
// Uses qb/js/sim/math.js for cross-engine determinism.
import { FIELD_WIDTH, CENTER_X, GOAL_OPP, END_LINE_OPP } from "../../../qb/js/sim/field.js";
import { clamp } from "../../../qb/js/sim/geom.js";
import { hypot } from "../../../qb/js/sim/math.js";
import { createRng } from "../../../qb/js/sim/rng.js";
import { KNOBS } from "../../../qb/js/sim/knobs.js";
import { createPlayer, steer, brake, integrate, recordTrail, speedOf } from "../../../qb/js/sim/players.js";
import {
  COVERAGES,
  defenseRoster,
  buildZones,
  assignCoverage,
  alignDefender,
  separateDefenders,
  separateTellPaths,
  chooseShownShell,
  matchPersonnel,
  fakeRead,
} from "../../../qb/js/sim/defense.js";
import { contactStep } from "../../../qb/js/sim/coverage.js";
import { pressureRead } from "../../../qb/js/sim/rush.js";
import { ballStep, inFlightContest, resolveCatch } from "../../../qb/js/sim/ball.js";
import { ARCHETYPES, DROP_STYLES, normalizePlay } from "./schema.js";
import { checkPlayLegality, checkLivePassLegality } from "./nfl-rules.js";
import { compileCustomRoute } from "./custom-routes.js";
import { createPasserAi, passerAiStep } from "./passer-ai.js";
import { startCarry, stepCarrier, tryTackles, pursue, outOrScored } from "./ball-carrier.js";
import { planRunBlocks, stepRunBlocker, stepRunDefender, stepPairs, makeRoom, makePocketRoom, escort } from "./run-blocking.js";
import { beginWay, stepWay, endOfWay } from "./ball-path.js";
import { hasSteps } from "./ball-steps.js";
import { setUpDefense, setUpDrop, stepPassDefender, stepReceiver, stepPassBlocker, stepDropback } from "./pass-play.js";

export const DT = 1 / 60;
const TAPE_STRIDE = 2; // 30 fps replay tape
const SACK_DIST = 0.9;
const MAX_PLAY_T = 11.5;
const MAX_WAY_T = 18; // and for one whose ball may go through several hands before a slow man runs all the way
const HAND_REACH = 1.3; // yards apart at which the back can take a handoff
const PITCH_AFTER = 0.5; // seconds: a back still out of reach by now gets a pitch
const PITCH_SPEED = 13; // yards a second
const SLIDE_ROOM = 2.4; // yards from a tackler at which a scrambling quarterback gives himself up
const EASE_CATCH = 0.12; // seconds the picture takes to bring a ball caught at arm's length into his hands

// Seconds behind what a receiver does that a man on him is.
const REACT = { CB: 0.19, S: 0.21, LB: 0.24 };

const DEF_JERSEYS = {
  LE: 97, LDT: 95, RDT: 91, RE: 99,
  MIKE: 54, WILL: 58, SAM: 55,
  LCB: 21, RCB: 24, NB: 29, DIME: 31, FS: 33, SS: 22,
};

// Build defensive receiver numbering including any legally eligible player
// (including tackle-eligible OL or split-out QB!) so assignCoverage covers them.
// On a direct snap to a non-QB, a quarterback aligned tight behind the line
// inside the tackle box (as if audibling, e.g. Philly Special) isn't treated
// as a pre-snap man-coverage receiver.
function numberCustomReceivers(offense, ballX, passActorId, noFlags, los = 30, situationDefense = false) {
  const L = [];
  const R = [];
  const backs = [];
  for (const p of offense) {
    if (p.id === passActorId) continue;
    if (situationDefense && p.pos === "QB" && Math.abs(p.x - ballX) <= 4.2 && p.y >= los - 2.2) continue;
    const isRouteOrSkill = p.pos !== "OL" || p.reportedEligible || p.role === "route";
    if (!isRouteOrSkill) continue;
    if (!noFlags && !p.eligible && p.pos === "OL") continue;
    const inBackfield = (p.pos === "RB" || p.pos === "FB") && Math.abs(p.x - ballX) < 3.4;
    if (inBackfield) backs.push(p);
    else if (p.x < ballX) L.push(p);
    else R.push(p);
  }
  L.sort((a, b) => a.x - b.x);
  R.sort((a, b) => b.x - a.x);
  let strong;
  if (L.length !== R.length) strong = R.length > L.length ? 1 : -1;
  else {
    const teR = R.some((p) => p.pos === "TE" && Math.abs(p.x - ballX) < 4.8);
    const teL = L.some((p) => p.pos === "TE" && Math.abs(p.x - ballX) < 4.8);
    strong = teR !== teL ? (teR ? 1 : -1) : ballX <= CENTER_X ? 1 : -1;
  }
  const map = {};
  L.forEach((p, i) => (map[`L${i + 1}`] = p));
  R.forEach((p, i) => (map[`R${i + 1}`] = p));
  const S = strong > 0 ? R : L;
  const W = strong > 0 ? L : R;
  S.forEach((p, i) => (map[`S${i + 1}`] = p));
  W.forEach((p, i) => (map[`W${i + 1}`] = p));
  if (backs.length) map.RB = backs[backs.length - 1];
  if (backs.length > 1) map.FB = backs[0];
  return { map, strong, L, R, backs };
}

function applyShortYardageAlignment(pos, d, state, a) {
  const { ballX, los, goalLine } = state;
  const manTarget = a.t === "man" && a.targetId ? state.byId[a.targetId] : null;
  const manWide = !!(manTarget && Math.abs(manTarget.x - ballX) > 6.5);
  const strong = state.numbering?.strong || 1;
  if (d.role === "LDT" || d.role === "RDT") {
    const dtShade = goalLine ? 1.85 : 1.92;
    pos.x = ballX + (d.role === "LDT" ? -dtShade : dtShade);
    pos.y = los + 0.95;
  } else if (d.role === "LE" || d.role === "RE") {
    const edge = goalLine ? 3.8 : 3.5;
    pos.x = ballX + (d.role === "LE" ? -edge : edge);
    pos.y = los + 1.0;
  } else if (d.role === "MIKE") {
    if (!manWide) pos.x = ballX;
    pos.y = los + (goalLine ? 2.85 : 2.95);
  } else if (d.role === "WILL") {
    if (!manWide) pos.x = ballX - strong * (goalLine ? 2.95 : 4.5);
    pos.y = los + (goalLine ? 2.35 : 2.45);
  } else if (d.role === "SAM") {
    if (!manWide) pos.x = ballX + strong * (goalLine ? 3.15 : 4.6);
    pos.y = los + (goalLine ? 2.35 : 2.45);
  } else if (d.role === "NB") {
    if (!manWide) pos.x = goalLine ? clamp(pos.x, ballX - 5.2, ballX + 5.2) : ballX + strong * 4.6;
    pos.y = Math.min(pos.y, los + (goalLine ? 2.2 : 2.45));
  } else if (d.role === "SS") {
    if (!manWide) {
      const ssSide = goalLine && state.defPersonnel !== "base" ? strong : -strong;
      pos.x = ballX + ssSide * (goalLine ? 4.5 : 3.4);
    }
    pos.y = los + (goalLine ? 3.1 : 3.45);
  } else if (d.role === "FS") {
    pos.y = Math.min(pos.y, END_LINE_OPP - 1.8, los + (goalLine ? 5.2 : 11.5));
  } else if (d.pos === "CB") {
    const cbSide = d.role === "LCB" ? -1 : 1;
    if (!goalLine && !manWide && Math.abs(pos.x - ballX) < 5.2) pos.x = ballX + cbSide * 5.6;
    pos.y = Math.min(pos.y, los + (goalLine ? 2.1 : 4.5));
  }
}

function buildDefense(state, coverageKey, defPersonnel, disguise, runCred) {
  const numbering = numberCustomReceivers(state.offense, state.ballX, state.qb.id, state.noFlags, state.los, state.situationDefense);
  state.numbering = numbering;
  state.zones = buildZones(state.ballX, numbering.strong);
  if (state.los > GOAL_OPP - 18) {
    const maxDepth = Math.max(4, END_LINE_OPP - 1.5 - state.los);
    for (const z of Object.values(state.zones)) {
      z.ld = Math.min(z.ld, maxDepth);
      z.d1 = Math.min(z.d1, maxDepth);
      z.d0 = Math.min(z.d0, Math.max(0, z.d1 - 1));
    }
  }
  if (state.shortYardage) {
    const underCap = state.goalLine ? 4.5 : 6.0;
    for (const z of Object.values(state.zones)) {
      if (z.kind !== "deep") {
        z.ld = Math.min(z.ld, state.goalLine ? 3.2 : 4.5);
        z.d1 = Math.min(z.d1, underCap);
        z.d0 = Math.min(z.d0, Math.max(0, z.d1 - 1.5));
      }
    }
  }

  const rosterSpec = defenseRoster(defPersonnel);
  state.defense = [];
  for (const r of rosterSpec) {
    const p = createPlayer({
      id: `d_${r.role}`,
      side: "D",
      pos: r.pos,
      role: r.role,
      label: r.role,
      x: state.ballX,
      y: state.los + 5,
      num: DEF_JERSEYS[r.role] || 50,
    });
    state.defense.push(p);
    state.byId[p.id] = p;
  }

  const call = COVERAGES[coverageKey] || COVERAGES.cover3;
  state.coverageKey = COVERAGES[coverageKey] ? coverageKey : "cover3";
  if (disguise === "none") state.shownShell = call.shell;
  else if (disguise === "twoHigh") state.shownShell = "twoHigh";
  else if (disguise === "oneHigh") state.shownShell = "oneHigh";
  else state.shownShell = chooseShownShell(state.coverageKey, state.rng, state.knobs.disguiseRate);

  const assigns = assignCoverage(state.coverageKey, state.defense.map((d) => ({ role: d.role, pos: d.pos, id: d.id })), numbering);
  const disguised = state.shownShell !== call.shell;
  state.disguised = disguised;
  state.press = state.shortYardage
    ? state.rng.chance(state.goalLine ? 0.85 : call.family === "C0" ? 0.78 : 0.55)
    : state.rng.chance(call.family === "C0" ? 0.65 : call.family === "C2" ? 0.35 : 0.22);

  // Box tilt subtly adjusts LB/SS starting depth (expecting run tightens box).
  const boxShift = (runCred - 0.5) * -1.8;

  for (const d of state.defense) {
    const a = assigns[d.role] || { t: "zone", zone: "hookMid" };
    const truePos = alignDefender(d.role, d.pos, call.shell, a, numbering, state.ballX, state.los, state.press);
    const showPos = alignDefender(d.role, d.pos, state.shownShell, a, numbering, state.ballX, state.los, state.press && !disguised);
    if (d.pos === "LB" || (d.pos === "S" && d.role === "SS" && call.shell === "oneHigh")) {
      truePos.y = Math.max(state.los + 1.4, truePos.y + boxShift);
      showPos.y = Math.max(state.los + 1.4, showPos.y + boxShift);
    }
    if (state.shortYardage) {
      applyShortYardageAlignment(truePos, d, state, a);
      applyShortYardageAlignment(showPos, d, state, a);
    }
    d.ai = {
      assign: a,
      react: (REACT[d.pos] ?? 0.24) * state.knobs.defReact,
      ballReact: (0.26 + state.rng.range(-0.04, 0.06)) * state.knobs.defReact,
      bias: state.rng.range(-0.5, 0.5),
      eyeTrust: d.pos === "S" ? 1 : d.pos === "LB" ? 0.85 : 0.45,
      expand: state.rng.next(),
      rotateDelay: 0,
    };
    d.show = showPos;
    d.truePre = truePos;
    d.x = showPos.x;
    d.y = showPos.y;
    d.facing = -Math.PI / 2;
  }

  const showItems = state.defense.map((d) => ({ id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: d.show.x, y: d.show.y }));
  const trueItems = state.defense.map((d) => ({ id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: d.truePre.x, y: d.truePre.y }));
  separateDefenders(showItems, { ballX: state.ballX, los: state.los });
  separateDefenders(trueItems, { ballX: state.ballX, los: state.los });
  const maxDefY = state.los > GOAL_OPP - 18 ? END_LINE_OPP - 1.2 : Infinity;
  for (let i = 0; i < state.defense.length; i++) {
    const sy = Math.min(showItems[i].y, maxDefY);
    const ty = Math.min(trueItems[i].y, maxDefY);
    state.defense[i].show = { x: showItems[i].x, y: sy };
    state.defense[i].truePre = { x: trueItems[i].x, y: ty };
    state.defense[i].x = showItems[i].x;
    state.defense[i].y = sy;
  }
  if (disguised) separateTellPaths(state.defense, { ballX: state.ballX, los: state.los, fake: !!call.fake });

  // Snapshot coverage reveal metadata for post-play All-22 replay.
  state.coverageReveal = {
    coverageKey: state.coverageKey,
    coverageName: call.name,
    family: call.family,
    personnel: defPersonnel,
    shownShell: state.shownShell,
    trueShell: call.shell,
    disguised,
    defenders: state.defense.map((d) => {
      const a = d.ai.assign;
      const zone = a.t === "zone" ? state.zones[a.zone] : null;
      return {
        id: d.id,
        role: d.role,
        pos: d.pos,
        assignType: a.t,
        zoneKey: a.t === "zone" ? a.zone : null,
        zone: zone ? { kind: zone.kind, lx: zone.lx, ld: zone.ld, x0: zone.x0, x1: zone.x1, d0: zone.d0, d1: zone.d1 } : null,
        manTargetId: a.t === "man" ? a.targetId : null,
      };
    }),
  };
}

// Record one frame of replay tape (compact value objects for instant scrubbing).
function captureFrame(state) {
  if (!state.recordTape) return;
  const b = state.ball;
  state.tape.push({
    t: state.t,
    phase: state.phase,
    carrier: state.carrier || null,
    activeReadId: state.passerAi ? state.passerAi.activeReadId : null,
    qbEyes: state.qbEyes ? { angle: state.qbEyes.angle, targetId: state.qbEyes.targetId } : null,
    pressure: state.pressure ? { level: state.pressure.level, ttc: state.pressure.ttc } : null,
    penalty: state.penalty || null,
    ball: {
      state: b.state,
      x: b.x ?? (state.carrier && state.byId[state.carrier] ? state.byId[state.carrier].x : state.qb.x),
      y: b.y ?? (state.carrier && state.byId[state.carrier] ? state.byId[state.carrier].y : state.qb.y),
      z: b.z ?? 1.4,
      from: b.from ? { x: b.from.x, y: b.from.y } : null,
      target: b.target ? { x: b.target.x, y: b.target.y } : null,
      type: b.type || "bullet",
      T: b.T || 0,
      releaseT: b.releaseT || 0,
    },
    offense: state.offense.map((p) => ({
      id: p.id,
      label: p.label,
      pos: p.pos,
      num: p.num,
      x: p.x,
      y: p.y,
      vx: p.vx,
      vy: p.vy,
      facing: p.facing,
      status: p.status,
      eligible: !!p.eligible,
      down: p.down || 0,
    })),
    defense: state.defense.map((d) => ({
      id: d.id,
      role: d.role,
      pos: d.pos,
      num: d.num,
      x: d.x,
      y: d.y,
      vx: d.vx,
      vy: d.vy,
      facing: d.facing,
      rushPhase: d.rush ? d.rush.phase : null,
      assignType: d.ai?.assign?.t || "zone",
      down: d.down || 0,
    })),
  });
}

// Create a Sandbox simulation session for a PlaySpec against a chosen defense.
export function createSandboxPlay(rawSpec, options = {}) {
  const spec = normalizePlay(rawSpec);
  const seed = options.seed ?? 101;
  const rng = createRng(seed);
  const los = clamp(options.los ?? 30, 5, GOAL_OPP - 1);
  const ballX = clamp(options.ballX ?? CENTER_X, 14, FIELD_WIDTH - 14);
  const down = options.down ?? 1;
  const togo = Math.min(options.togo ?? 10, GOAL_OPP - los);
  const runCred = clamp(options.runCred ?? 0.5, 0.1, 0.9);
  const noFlags = !!options.noFlags;
  const legality = checkPlayLegality(spec);

  const passNode = (spec.ballGraph?.nodes || []).find((n) => n.kind === "pass") || null;
  const isRunPlay = spec.playType === "run" || (!passNode && Object.values(spec.assignments).some((a) => a.role === "runner"));
  const dropCfg = DROP_STYLES[spec.drop?.style] || DROP_STYLES["3step"];

  const state = {
    rng,
    knobs: { ...KNOBS },
    spec,
    legality,
    noFlags,
    los,
    ballX,
    down,
    togo,
    situationDefense: !!options.situationDefense,
    shortYardage: !!options.shortYardage,
    goalLine: !!options.goalLine,
    dir: spec.drop?.bootDir || 1,
    t: 0,
    presnapT: 0,
    tickCount: 0,
    phase: "presnap",
    isRunPlay,
    passNode,
    offense: [],
    defense: [],
    byId: {},
    receivers: [],
    rushers: [],
    blockers: [],
    zones: {},
    ball: { state: "held", x: ballX, y: los, z: 1.3 },
    carrier: null,
    qb: null,
    qbSet: false,
    qbRunner: false,
    qbEyes: null,
    qbDrift: 0,
    pocketCollapse: 0,
    scramble: null,
    slide: spec.protection?.slide === 1 ? 1 : -1,
    drop: setUpDrop(spec.drop?.style || "3step", dropCfg, isRunPlay),
    bootSide: dropCfg.boot ? spec.drop?.bootDir || 1 : 0,
    fake: dropCfg.fake ? fakeRead(runCred) : null,
    runCred,
    runBlocking: isRunPlay,
    stunt: null,
    screen: null,
    pressure: { level: "clean", ttc: 9, angle: 0, rusherId: null },
    weather: { kind: "clear", mph: 0, wind: { x: 0, y: 0 } },
    motion: null,
    motionDone: false,
    handoffDone: false,
    penalty: null,
    ignoredFlags: noFlags && !legality.legal ? legality.errors : [],
    throwInfo: null,
    result: null,
    events: [],
    recordTape: options.recordTape !== false,
    tape: [],
    coverageReveal: null,
    passerAi: null,
    // The rest of what qb/js/sim/coverage.js keeps on the state (its plans, who
    // has whom, the middle safety) it works out for itself on first use.
    addOns: 0,
    deepPlanT: -1,
    split: null,
    zoneMatchT: -1,
    helpSitT: -1,
    plasterT: -1,
    blockRobT: -1,
  };

  // Build 11 offensive players from PlaySpec.
  for (const ps of spec.players) {
    const x = clamp(ballX + ps.align.dx, 1.4, FIELD_WIDTH - 1.4);
    const y = clamp(los + ps.align.dy, 1, END_LINE_OPP - 1.5);
    const arch = ARCHETYPES[ps.archetype] || ARCHETYPES.balancedBack;
    const p = createPlayer({
      id: ps.id,
      side: "O",
      pos: ps.pos,
      role: spec.assignments[ps.id]?.role || "block",
      label: ps.label,
      x,
      y,
      num: ps.num,
    });
    p.attrs.speed *= arch.speed;
    p.attrs.hands = clamp(p.attrs.hands + arch.hands, 0.25, 0.97);
    if (ps.reportedEligible) p.attrs.hands = Math.max(p.attrs.hands, 0.62); // the lineman a team throws to is one who can catch
    p.blockSkill = arch.block;
    p.power = ps.archetype === "powerBack" ? 1.18 : p.pos === "TE" ? 1.08 : 1;
    p.reportedEligible = !!ps.reportedEligible;
    p.eligible = !!legality.playerStatus[ps.id]?.eligible;
    p.onLos = !!legality.playerStatus[ps.id]?.onLos;
    p.home = { x, y };
    p.facing = Math.PI / 2;
    p.assignSpec = spec.assignments[ps.id] || { role: "block", block: { kind: "passPro" } };
    state.offense.push(p);
    state.byId[p.id] = p;
  }

  state.qb = state.byId[spec.ballGraph?.snapTo] || state.offense.find((p) => p.pos === "QB") || state.offense[0];
  state.ball.x = state.qb.x;
  state.ball.y = state.qb.y;

  // Pick defensive personnel & build defense using qb/js/sim/defense.js.
  const defPersonnel =
    options.defPersonnel && options.defPersonnel !== "auto"
      ? options.defPersonnel
      : matchPersonnel(spec.personnel, { down, togo }, { runRead: runCred });
  state.defPersonnel = defPersonnel;
  buildDefense(state, options.coverage || "cover3", defPersonnel, options.disguise || "auto", runCred);

  // Prepare pre-snap motion if any.
  const motionStep = (spec.presnap || []).find((s) => s.kind === "motion" && s.path && s.path.length);
  if (motionStep && state.byId[motionStep.playerId]) {
    const mover = state.byId[motionStep.playerId];
    const pts = motionStep.path.map((pt) => ({
      x: clamp(ballX + pt.dx, 1.5, FIELD_WIDTH - 1.5),
      y: clamp(los + pt.dy, 1, los - 0.1),
      speedFrac: clamp(pt.speedFrac ?? 0.85, 0.5, 1.0),
    }));
    const manDef = state.defense.find((d) => d.ai.assign.t === "man" && d.ai.assign.targetId === mover.id) || null;
    state.motion = {
      id: mover.id,
      trigger: motionStep.trigger || "snapAtEnd",
      pts,
      idx: 0,
      followerId: manDef ? manDef.id : null,
      done: false,
    };
  } else {
    state.motionDone = true;
  }

  // The luck of a snap is its own in each coverage: the same block doesn't break
  // down at the same moment against all of them. Blocks and tackles, and the
  // passer, each have a stream, so one never moves another's dice.
  const luck = `${seed}:${options.coverage || "cover3"}`;
  state.rng = createRng(`${luck}:snap`);
  state.dice = createRng(`${luck}:contact`);
  state.passerAi = createPasserAi(createRng(`${luck}:passer`));
  captureFrame(state);
  return state;
}

function beginLivePlay(state) {
  // Re-evaluate legality at snap; under Strict NFL Rules an illegal play draws a 5-yd flag!
  if (!state.noFlags && !state.legality.legal) {
    const pen = state.legality.primaryPenalty;
    state.penalty = pen;
    state.phase = "dead";
    state.result = {
      kind: "penalty",
      yards: -pen.yards,
      penalty: pen,
      penalties: state.legality.errors,
      note: `FLAG: ${pen.rule} (${pen.yards} yds) — ${pen.summary}`,
      t: state.t,
    };
    state.events.push({ t: state.t, kind: "penalty", rule: pen.rule, summary: pen.summary });
    captureFrame(state);
    return;
  }

  state.phase = "live";
  state.t = 0;
  if (hasSteps(state.spec)) {
    beginWay(state);
    return;
  }

  const qb = state.qb;

  // Partition offense into receivers, blockers, and runner.
  state.receivers = [];
  state.blockers = [];
  state.runner = null;
  for (const p of state.offense) {
    p.home = { x: p.x, y: p.y };
    if (p.id === qb.id && !state.isRunPlay) continue;
    const asgn = p.assignSpec || { role: "block" };
    if (state.isRunPlay && asgn.role === "runner") {
      state.runner = p;
      const runPts = (asgn.run?.pts || []).map((pt) => ({
        x: clamp(state.ballX + pt.dx, 1.6, FIELD_WIDTH - 1.6),
        y: clamp(state.los + pt.dy, 1, END_LINE_OPP - 1.0),
      }));
      p.runPath = runPts.length ? runPts : [{ x: state.ballX + 1.8, y: state.los + 0.5 }, { x: state.ballX + 2.5, y: state.los + 8 }];
      p.runIdx = 0;
    } else if (!state.isRunPlay && asgn.role === "route" && asgn.route?.pts?.length) {
      p.route = compileCustomRoute(p, asgn.route, state.ballX, state.los);
      p.routeKey = p.route.key;
      state.receivers.push(p);
    } else if (p.id !== qb.id) {
      p.status = "blocking";
      p.route = { key: "block", name: "block", block: true, pts: [] };
      p.routeKey = "block";
      state.blockers.push(p);
    }
  }

  // Fallback runner on a run play if user switched playType to run without assigning a runner.
  if (state.isRunPlay && !state.runner) {
    state.runner = state.offense.find((p) => p.pos === "RB" || p.pos === "FB") || state.qb;
    if (state.situationDefense) {
      state.blockers = state.blockers.filter((b) => b !== state.runner);
      state.runner.status = "live";
    }
    state.runner.runPath = [
      { x: clamp(state.ballX + 1.6, 2, FIELD_WIDTH - 2), y: state.los + 0.5 },
      { x: clamp(state.ballX + 2.4, 2, FIELD_WIDTH - 2), y: state.los + 8 },
    ];
    state.runner.runIdx = 0;
  }

  if (state.isRunPlay) {
    planRunBlocks(state);
  } else {
    setUpDefense(state);
  }
}

function stepPresnap(state, dt) {
  state.presnapT += dt;
  const m = state.motion;
  if (m && !m.done) {
    const p = state.byId[m.id];
    const wp = m.pts[m.idx];
    steer(p, wp.x, wp.y, dt, { speedFrac: wp.speedFrac, arrive: m.trigger !== "snapOnCross" && m.idx === m.pts.length - 1 });
    integrate(p, dt);
    if (m.followerId) {
      const f = state.byId[m.followerId];
      steer(f, p.x, Math.max(state.los + 1.2, f.y), dt, { speedFrac: 0.78, arrive: true });
      integrate(f, dt);
    }
    const dist = hypot(wp.x - p.x, wp.y - p.y);
    if (dist < 0.6) {
      if (m.idx < m.pts.length - 1) m.idx += 1;
      else {
        m.done = true;
        state.motionDone = true;
      }
    }
    if (m.trigger === "snapOnCross" && m.idx === m.pts.length - 1 && dist < 1.8) {
      state.motionDone = true;
      beginLivePlay(state);
      return;
    }
  }
  if (state.motionDone && state.presnapT >= 0.45) {
    beginLivePlay(state);
  }
}

function finishPlay(state, result) {
  state.phase = "dead";
  state.result = { ...result, t: state.t };
  captureFrame(state);
}

const gainOf = (state, c, td = false) => {
  const raw = Math.min(c.y, GOAL_OPP) - state.los;
  let yards = Math.round(raw * 10) / 10 || 0;
  // Never round a non-TD tackle/catch at 99.96 up to reaching the goal line.
  if (!td && state.los + yards >= GOAL_OPP) {
    yards = Math.floor((GOAL_OPP - state.los - 0.05) * 10) / 10;
  }
  return yards;
};
const signed = (yards) => `${yards >= 0 ? "+" : ""}${yards.toFixed(1)}`;

// The carrier is down, out or in: the result is where he is.
function endCarry(state, c, how, by = null) {
  const td = how === "td";
  const yards = gainOf(state, c, td);
  if (state.way?.pass || state.way?.log.length) return finishPlay(state, endOfWay(state, c, how, by, yards));
  const oob = how === "oob";
  const tackler = by ? state.byId[by] : null;
  const kind = state.isRunPlay ? "run" : c === state.qb ? "scramble" : "complete";
  const end = td ? "" : oob ? " out of bounds" : "";
  const tail = tackler ? ` (tackled by ${tackler.role})` : how === "slide" ? " and slides" : "";
  let note;
  if (kind === "run") note = td ? `TOUCHDOWN! ${c.label} runs it in (${yards.toFixed(1)} yds).` : `${c.label} run${end} for ${signed(yards)} yds${tail}.`;
  else if (kind === "scramble") {
    if (!td && yards < 0) {
      finishPlay(state, { kind: "sack", yards, by, carrierId: c.id, note: tackler ? `SACKED by ${tackler.role} for ${yards.toFixed(1)} yds.` : `SACKED for ${yards.toFixed(1)} yds.` });
      return;
    }
    note = td ? `TOUCHDOWN! ${c.label} scrambles in (${yards.toFixed(1)} yds).` : `${c.label} scrambles${end} for ${signed(yards)} yds${tail}.`;
  } else note = td ? `TOUCHDOWN! ${state.qb.label} to ${c.label} (${yards.toFixed(1)} yds).` : `COMPLETE to ${c.label}${end} for ${signed(yards)} yds${tail}.`;
  finishPlay(state, { kind, yards, td, oob, by, carrierId: c.id, note });
}

function carryBall(state, c) {
  const e = state.catchEase;
  const k = e ? clamp((state.t - e.t) / EASE_CATCH, 0, 1) : 1;
  state.ball.x = e ? e.x + (c.x - e.x) * k : c.x;
  state.ball.y = e ? e.y + (c.y - e.y) * k : c.y;
  state.ball.z = 1.3;
}

// Move the carrier, let the defense at him, and call it if he is down.
function runWithIt(state, c, dt, opts) {
  const down = stepCarrier(state, c, dt, opts);
  integrate(c, dt);
  carryBall(state, c);
  const at = outOrScored(c);
  if (at) return endCarry(state, c, at);
  if (down) return endCarry(state, c, "tackle", down.by);
}

function exchange(state, dt) {
  const { qb, runner } = state;
  if (runner === qb) {
    state.handoffDone = true;
    startCarry(state, runner, "run");
    state.ball.state = "carried";
    return;
  }
  const first = runner.runPath[0];
  const pitch = state.pitch;
  steer(qb, (qb.x * 2 + runner.x) / 3, (qb.y * 2 + runner.y) / 3, dt, { speedFrac: 0.6, arrive: true });
  steer(runner, first.x, Math.min(state.los - 0.6, first.y), dt, { speedFrac: 0.85, arrive: false });
  integrate(qb, dt);
  integrate(runner, dt);
  if (pitch) {
    const left = hypot(runner.x - state.ball.x, runner.y - state.ball.y);
    const step = PITCH_SPEED * dt;
    if (left > step + 0.3) {
      state.ball.x += ((runner.x - state.ball.x) / left) * step;
      state.ball.y += ((runner.y - state.ball.y) / left) * step;
      return;
    }
  } else {
    state.ball.x = qb.x;
    state.ball.y = qb.y;
    if (hypot(qb.x - runner.x, qb.y - runner.y) >= HAND_REACH) {
      if (state.t >= PITCH_AFTER) {
        state.pitch = true;
        state.ball.state = "pitch";
      }
      return;
    }
  }
  state.handoffDone = true;
  startCarry(state, runner, "run");
  state.ball.state = "carried";
}

// How closely the back keeps to his path: as drawn in the backfield, less
// once he picks his hole, and hardly at all once he is through it.
const PATH = { back: 5, hole: 2.4, through: 0.5 };

// Live 60 Hz physics for run plays: the exchange, the blocks, the fits, and the
// back reading his lane off all of it.
function stepLiveRun(state, dt) {
  const { qb, runner } = state;
  if (!state.handoffDone) exchange(state, dt);
  else {
    if (runner !== qb) {
      brake(qb, dt);
      integrate(qb, dt);
    }
    const path = runner.runPath;
    while (runner.runIdx < path.length - 1 && (hypot(path[runner.runIdx].x - runner.x, path[runner.runIdx].y - runner.y) < 1.2 || runner.y > path[runner.runIdx].y + 0.2)) runner.runIdx += 1;
    const wp = path[runner.runIdx];
    const through = runner.y > state.los + 0.8;
    const guide = through && runner.y > wp.y ? null : { x: wp.x, y: Math.max(wp.y, runner.y + 0.5), w: through ? PATH.through : wp.y < state.los - 0.5 ? PATH.back : PATH.hole };
    // He is patient to the line and hits it once he is there.
    runWithIt(state, runner, dt, { guide, pace: runner.y < state.los - 2 ? 0.86 : 1 });
    if (state.phase === "dead") return;
  }

  for (const b of state.blockers) {
    stepRunBlocker(state, b, runner, dt);
    if (!b.pair) integrate(b, dt);
  }
  stepPairs(state, runner, dt);
  for (const d of state.defense) {
    if (d.pair) continue;
    stepRunDefender(state, d, runner, dt);
    integrate(d, dt);
  }
  makeRoom(state, runner, dt);
  if (state.handoffDone) tryTackles(state, runner);
}

function stepLivePass(state, dt) {
  const qb = state.qb;
  state.pocketCollapse = state.t > state.lastBeat + 0.35 ? clamp((state.t - state.lastBeat - 0.35) * 0.9, 0, 1.2) : 0;

  if (state.qbRunner) {
    if (!state.carry) {
      state.scramble = { t0: state.t };
      state.qbEyes = null;
      startCarry(state, qb, "scramble");
      qb.faceTarget = null;
    }
    if (qb.y > state.los + 1 && !state.carry.wrap) {
      state.ball.state = "carried";
      if (qb.y > state.los + 2 && tacklerNear(state, qb, SLIDE_ROOM)) return endCarry(state, qb, "slide");
    }
    runWithIt(state, qb, dt, { pace: 0.97 });
    if (state.phase === "dead") return;
  } else {
    stepDropback(state, dt);
    integrate(qb, dt);
    if (state.phase === "live") {
      state.ball.x = qb.x;
      state.ball.y = qb.y;
    }
  }

  for (const r of state.receivers) {
    stepReceiver(state, r, dt);
    integrate(r, dt);
    recordTrail(r, state.t);
    contactStep(state, r);
  }
  for (const b of state.blockers) {
    stepPassBlocker(state, b, dt);
    integrate(b, dt);
  }
  for (const d of state.defense) {
    if (d.pair) continue;
    stepPassDefender(state, d, dt);
    integrate(d, dt);
  }
  makePocketRoom(state, dt);
  state.pressure = pressureRead(state);

  if (state.phase === "live") {
    if (state.qbRunner) tryTackles(state, qb);
    else {
      if (sacked(state)) return;
      passerAiStep(state.passerAi, state, dt);
      // A pass thrown past the line, or with a lineman downfield, draws a flag if it is caught.
      if (state.phase === "air" && !state.noFlags && !state.ball.throwaway) {
        state.livePenaltyPending = checkLivePassLegality(state, { passer: qb, targetY: state.ball.target.y });
      }
    }
  }
  if (state.phase === "air") stepFlight(state, dt);
}

function tacklerNear(state, c, room) {
  for (const d of state.defense) {
    if (d.down > 0 || (d.rush && d.rush.phase === "engaged")) continue;
    if (hypot(d.x - c.x, d.y - c.y) < room) return d;
  }
  return null;
}

function sacked(state) {
  const qb = state.qb;
  for (const d of state.defense) {
    if (d.down > 0 || (d.rush && d.rush.phase === "engaged") || hypot(d.x - qb.x, d.y - qb.y) > SACK_DIST) continue;
    // A quarterback on the move can make the first man miss.
    if (!d.missedQb && speedOf(qb) > 3 && state.dice.chance(0.25)) {
      d.missedQb = true;
      d.down = 0.5;
      continue;
    }
    const yards = Math.min(0, gainOf(state, qb));
    finishPlay(state, { kind: "sack", yards, by: d.id, note: `SACKED by ${d.role} for ${yards.toFixed(1)} yds.` });
    return true;
  }
  return false;
}

function stepFlight(state, dt) {
  const qb = state.qb;
  const flight = ballStep(state, dt);
  const mid = inFlightContest(state, state.rng);
  if (mid) {
    state.ball.state = "dead";
    const who = state.byId[mid.by]?.role || "defense";
    if (mid.kind === "int") finishPlay(state, { kind: "int", yards: 0, turnover: true, by: mid.by, note: `INTERCEPTED in flight by ${who}!` });
    else finishPlay(state, { kind: "incomplete", yards: 0, by: mid.by, why: mid.kind, note: `Pass ${mid.kind} by ${who}.` });
    return;
  }
  if (flight !== "arrived") return;
  const res = resolveCatch(state, state.rng);
  if (res.kind === "complete" && res.rec) {
    const c = res.rec;
    if (!state.noFlags) {
      const pen = state.livePenaltyPending || checkLivePassLegality(state, { passer: null, targetY: state.los, catcherId: c.id });
      if (pen) {
        state.penalty = pen;
        finishPlay(state, { kind: "penalty", yards: -pen.yards, penalty: pen, penalties: [pen], note: `FLAG: ${pen.rule} (${pen.yards} yds) — ${pen.summary}` });
        return;
      }
    }
    state.phase = "yac";
    state.ball.state = "carried";
    state.catchEase = { x: state.ball.x, y: state.ball.y, t: state.t };
    state.yacStart = state.t;
    // Caught on the run across the field, or reaching back for it, he has to gather before he turns up.
    const across = Math.abs(c.vx) > 1.5 * Math.abs(c.vy);
    const behind = (state.ball.x - c.x) * c.vx + (state.ball.y - c.y) * c.vy < -0.4 * (speedOf(c) + 0.01);
    const keep = behind ? 0.45 : across ? 0.65 : 0.9;
    c.vx *= keep;
    c.vy *= keep;
    startCarry(state, c, "catch");
    if (res.toeTap) endCarry(state, c, "oob");
    else if (c.y >= GOAL_OPP) endCarry(state, c, "td");
    return;
  }
  state.ball.state = "dead";
  const by = res.def?.id || null;
  const who = res.def?.role || "defense";
  if (res.kind === "int") finishPlay(state, { kind: "int", yards: 0, turnover: true, by, note: `INTERCEPTED by ${who}!` });
  else {
    const why = res.kind === "pbu" ? `broken up by ${who}` : res.why || "incomplete";
    finishPlay(state, { kind: "incomplete", yards: 0, by: res.kind === "pbu" ? by : null, why, note: `Incomplete (${why}).` });
  }
}

// After the catch: he finds a lane, his teammates find somebody to block, and
// everybody else runs to cut him off.
function stepYac(state, dt) {
  const c = state.byId[state.carrier];
  runWithIt(state, c, dt);
  if (state.phase === "dead") return;
  brake(state.qb, dt);
  integrate(state.qb, dt);
  escort(state, c, dt);
  for (const o of state.offense) if (o.id !== c.id && o.id !== state.qb.id && !o.pair) integrate(o, dt);
  stepPairs(state, c, dt);
  for (const d of state.defense) {
    if (d.pair) continue;
    if (d.rush && d.rush.phase === "engaged" && state.t < state.ball.releaseT + 0.7) brake(d, dt);
    else pursue(state, d, c, dt);
    integrate(d, dt);
  }
  makeRoom(state, c, dt);
  tryTackles(state, c);
}

// What ball-path.js needs from here to play a snap whose ball changes hands.
const HANDS = { finishPlay, runWithIt, stepLivePass, stepFlight };

export function stepSandboxPlay(state, dt = DT) {
  if (state.phase === "dead") return true;
  state.tickCount += 1;

  if (state.phase === "presnap") {
    stepPresnap(state, dt);
  } else {
    state.t += dt;
    if (state.way) {
      stepWay(state, dt, HANDS);
    } else if (state.phase === "yac") {
      stepYac(state, dt);
    } else if (state.isRunPlay) {
      stepLiveRun(state, dt);
    } else {
      stepLivePass(state, dt);
    }
    if (state.phase !== "dead" && state.t >= (state.way ? MAX_WAY_T : MAX_PLAY_T)) {
      const c = state.byId[state.carrier] || state.qb;
      const yards = gainOf(state, c);
      const kind = state.isRunPlay ? "run" : c === state.qb ? "sack" : "complete";
      finishPlay(state, { kind, yards, note: `Whistle after ${signed(yards)} yds.` });
    }
  }

  if (state.phase !== "dead" && state.tickCount % TAPE_STRIDE === 0) {
    captureFrame(state);
  }
  return state.phase === "dead";
}

export function runSandboxPlay(rawSpec, options = {}, maxTicks = 1200) {
  const state = createSandboxPlay(rawSpec, options);
  // The cap is for the play itself: a long motion before the snap has room of its own.
  for (let i = 0; i < maxTicks * 10 && state.phase === "presnap"; i++) stepSandboxPlay(state, DT);
  for (let i = 0; i < maxTicks && state.phase !== "dead"; i++) {
    stepSandboxPlay(state, DT);
  }
  return state;
}

export { COVERAGES };
