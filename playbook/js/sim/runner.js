// Hands-off 11-on-11 Sandbox Simulation Runner for Playbook Designer.
// Reuses qb/js/sim/ coverage, rush, ball flight, defense alignment, and player
// kinematics directly without modifying any file in qb/js/sim/.
// Uses qb/js/sim/math.js for cross-engine determinism.
import { FIELD_WIDTH, CENTER_X, GOAL_OPP, END_LINE_OPP } from "../../../qb/js/sim/field.js";
import { clamp } from "../../../qb/js/sim/geom.js";
import { hypot, atan2, cos, sin } from "../../../qb/js/sim/math.js";
import { createRng } from "../../../qb/js/sim/rng.js";
import { KNOBS } from "../../../qb/js/sim/knobs.js";
import { createPlayer, steer, brake, integrate, recordTrail } from "../../../qb/js/sim/players.js";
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
import { coverageStep, contactStep, reactToBall } from "../../../qb/js/sim/coverage.js";
import { initRush, rushStep, blockStep, pressureRead } from "../../../qb/js/sim/rush.js";
import { ballStep, inFlightContest, resolveCatch } from "../../../qb/js/sim/ball.js";
import { ARCHETYPES, DROP_STYLES, normalizePlay } from "./schema.js";
import { checkPlayLegality, checkLivePassLegality } from "./nfl-rules.js";
import { compileCustomRoute, stepCustomRoute } from "./custom-routes.js";
import { createPasserAi, passerAiStep } from "./passer-ai.js";

export const DT = 1 / 60;
const TAPE_STRIDE = 2; // 30 fps replay tape
const SACK_DIST = 0.95;
const TACKLE_DIST = 1.05;
const MAX_PLAY_T = 11.5;

const DEF_JERSEYS = {
  LE: 97, LDT: 95, RDT: 91, RE: 99,
  MIKE: 54, WILL: 58, SAM: 55,
  LCB: 21, RCB: 24, NB: 29, DIME: 31, FS: 33, SS: 22,
};

// Build defensive receiver numbering including any legally eligible player
// (including tackle-eligible OL or split-out QB!) so assignCoverage covers them.
function numberCustomReceivers(offense, ballX, passActorId, noFlags) {
  const L = [];
  const R = [];
  const backs = [];
  for (const p of offense) {
    if (p.id === passActorId) continue;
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

function buildDefense(state, coverageKey, defPersonnel, disguise, runCred) {
  const numbering = numberCustomReceivers(state.offense, state.ballX, state.qb.id, state.noFlags);
  state.numbering = numbering;
  state.zones = buildZones(state.ballX, numbering.strong);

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
  state.press = state.rng.chance(call.family === "C0" ? 0.65 : call.family === "C2" ? 0.35 : 0.22);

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
    d.ai = {
      assign: a,
      react: (0.3 - 0.15 * d.attrs.cover) * state.knobs.defReact,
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
  for (let i = 0; i < state.defense.length; i++) {
    state.defense[i].show = { x: showItems[i].x, y: showItems[i].y };
    state.defense[i].truePre = { x: trueItems[i].x, y: trueItems[i].y };
    state.defense[i].x = showItems[i].x;
    state.defense[i].y = showItems[i].y;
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
  const los = clamp(options.los ?? 30, 5, GOAL_OPP - 5);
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
    drop: {
      style: spec.drop?.style || "3step",
      setDepth: dropCfg.depth,
      dur: dropCfg.dur,
      boot: dropCfg.boot,
      fake: dropCfg.fake,
      run: isRunPlay,
    },
    bootSide: dropCfg.boot ? spec.drop?.bootDir || 1 : 0,
    fake: dropCfg.fake ? fakeRead(runCred) : null,
    teamPaBite: dropCfg.fake ? clamp(runCred * 0.85, 0.15, 0.85) : 0,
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
    tape: [],
    coverageReveal: null,
    passerAi: null,
    addOns: [],
    deepMen: null,
    deepPlan: null,
    deepPlanT: -1,
    zoneMatch: null,
    zoneMatchT: -1,
    helpCount: null,
    helpCountT: -1,
    helpSit: new Set(),
    helpSitFlat: new Set(),
    helpSitT: -1,
    helpTaken: new Set(),
    plaster: null,
    plasterSpare: null,
    plasterT: -1,
    blockRob: new Map(),
    blockRobDeep: new Map(),
    blockRobT: -1,
    seamCarried: new Set(),
    middleSafety: null,
    lastBeat: null,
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
    p.blockSkill = arch.block;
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

  state.passerAi = createPasserAi(createRng(`${seed}:passer`));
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

  // Move disguised defenders off their show spot smoothly via coverageStep; set drop target.
  const qb = state.qb;
  const dropDepth = Math.max(state.los - qb.y, state.drop.setDepth);
  state.dropTarget = {
    x: clamp(qb.x + (state.drop.boot ? state.bootSide * 7.5 : 0), 5, FIELD_WIDTH - 5),
    y: clamp(state.los - dropDepth, 1, state.los - 1.5),
  };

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
    } else if (!state.isRunPlay && asgn.role === "route") {
      p.route = compileCustomRoute(p, asgn.route, state.ballX, state.los);
      p.routeKey = p.route.key;
      p.status = p.route.delay > 0 ? "blocking" : "route";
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
    state.runner.runPath = [
      { x: clamp(state.ballX + 1.6, 2, FIELD_WIDTH - 2), y: state.los + 0.5 },
      { x: clamp(state.ballX + 2.4, 2, FIELD_WIDTH - 2), y: state.los + 8 },
    ];
    state.runner.runIdx = 0;
  }

  // Collect pass rushers from defense assignments and initialize rush/protection.
  state.rushers = state.defense.filter((d) => d.ai.assign.t === "rush" || d.ai.assign.t === "blitz");
  if (!state.isRunPlay) {
    initRush(state, state.rng);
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

// Live 60 Hz physics for run plays (handoff mesh, pulling/drive/stalk blocks, lane vision, pursuit & tackle).
function stepLiveRun(state, dt) {
  const qb = state.qb;
  const runner = state.runner;
  const meshT = 0.36;

  if (!state.handoffDone) {
    const mx = (qb.x + runner.x) * 0.5;
    const my = (qb.y + runner.y) * 0.5;
    steer(qb, mx, my, dt, { speedFrac: 0.6, arrive: true });
    steer(runner, runner.runPath[0].x, Math.min(state.los - 0.6, runner.runPath[0].y), dt, { speedFrac: 0.85, arrive: false });
    integrate(qb, dt);
    integrate(runner, dt);
    state.ball.x = qb.x;
    state.ball.y = qb.y;
    if (state.t >= meshT || hypot(qb.x - runner.x, qb.y - runner.y) < 1.2) {
      state.handoffDone = true;
      state.carrier = runner.id;
      state.ball.state = "carried";
    }
  } else {
    brake(qb, dt);
    integrate(qb, dt);
    // Runner follows custom run path with live avoidance of nearest unblocked defender.
    const wp = runner.runPath[Math.min(runner.runIdx, runner.runPath.length - 1)];
    let tx = wp.x;
    let ty = wp.y;
    if (runner.runIdx >= runner.runPath.length - 1 && hypot(wp.x - runner.x, wp.y - runner.y) < 1.2) {
      ty = GOAL_OPP + 2;
    } else if (runner.runIdx < runner.runPath.length - 1 && hypot(wp.x - runner.x, wp.y - runner.y) < 1.1) {
      runner.runIdx += 1;
    }
    // Simple runner vision: nudge laterally away from an unblocked defender directly ahead.
    for (const d of state.defense) {
      if ((d.blockedUntil || 0) > state.t) continue;
      const dist = hypot(d.x - runner.x, d.y - runner.y);
      if (dist < 2.8 && d.y > runner.y - 0.4) {
        const push = (2.8 - dist) * 0.7;
        tx = clamp(tx + (runner.x >= d.x ? push : -push), 1.4, FIELD_WIDTH - 1.4);
      }
    }
    steer(runner, tx, ty, dt, { speedFrac: 1.0, arrive: false });
    integrate(runner, dt);
    state.ball.x = runner.x;
    state.ball.y = runner.y;
  }

  // Run blockers engage nearest defender in their zone / pull lane.
  for (const b of state.blockers) {
    const kind = b.assignSpec?.block?.kind || "runDrive";
    const dir = b.assignSpec?.block?.dir || 0;
    let targetDef = null;
    let bestD = kind === "stalk" ? 9.5 : 5.5;
    for (const d of state.defense) {
      const dd = hypot(d.x - (b.x + dir * 1.4), d.y - (b.y + 1.4));
      if (dd < bestD) {
        bestD = dd;
        targetDef = d;
      }
    }
    if (targetDef) {
      steer(b, targetDef.x, targetDef.y - 0.35, dt, { speedFrac: kind === "pullLead" ? 0.9 : 0.72, arrive: false });
      if (hypot(targetDef.x - b.x, targetDef.y - b.y) < 1.25) {
        const hold = 0.25 * (b.blockSkill || 1);
        targetDef.blockedUntil = Math.max(targetDef.blockedUntil || 0, state.t + hold);
      }
    } else {
      steer(b, b.x + dir * 1.5, b.y + 2.5, dt, { speedFrac: 0.65, arrive: false });
    }
    integrate(b, dt);
  }

  // Defenders react based on runCred and pursue the runner.
  const reactT = 0.42 - state.runCred * 0.28;
  for (const d of state.defense) {
    if ((d.blockedUntil || 0) > state.t) {
      brake(d, dt);
      steer(d, runner.x, runner.y, dt, { speedFrac: 0.25, arrive: false });
    } else if (state.t < reactT && d.pos !== "DL" && d.pos !== "EDGE") {
      steer(d, d.x, d.y + 0.5, dt, { speedFrac: 0.35, arrive: true });
    } else {
      const leadX = runner.x + runner.vx * 0.25;
      const leadY = runner.y + runner.vy * 0.25;
      steer(d, leadX, leadY, dt, { speedFrac: 0.96, arrive: false });
    }
    integrate(d, dt);
    if (state.handoffDone && hypot(d.x - runner.x, d.y - runner.y) < TACKLE_DIST) {
      const yards = Math.round((runner.y - state.los) * 10) / 10;
      finishPlay(state, { kind: "run", yards, by: d.id, carrierId: runner.id, td: runner.y >= GOAL_OPP, note: `${runner.label} run for ${yards >= 0 ? "+" : ""}${yards.toFixed(1)} yds (tackled by ${d.role}).` });
      return;
    }
  }

  if (runner.y >= GOAL_OPP) {
    const yards = Math.round((GOAL_OPP - state.los) * 10) / 10;
    finishPlay(state, { kind: "run", yards, td: true, carrierId: runner.id, note: `TOUCHDOWN! ${runner.label} runs it in (${yards.toFixed(1)} yds).` });
  } else if (runner.x <= 0.4 || runner.x >= FIELD_WIDTH - 0.4) {
    const yards = Math.round((runner.y - state.los) * 10) / 10;
    finishPlay(state, { kind: "run", yards, oob: true, carrierId: runner.id, note: `${runner.label} run out of bounds for ${yards >= 0 ? "+" : ""}${yards.toFixed(1)} yds.` });
  }
}

function stepLivePass(state, dt) {
  const qb = state.qb;

  // 1. Step QB dropback or scramble.
  if (state.phase === "live") {
    if (state.qbRunner) {
      let tx = qb.x + (qb.x < FIELD_WIDTH / 2 ? -2.5 : 2.5);
      let ty = GOAL_OPP + 2;
      for (const d of state.defense) {
        const dist = hypot(d.x - qb.x, d.y - qb.y);
        if (dist < 3.0 && d.y > qb.y - 0.5) {
          tx = clamp(qb.x + (qb.x >= d.x ? 3.5 : -3.5), 1.5, FIELD_WIDTH - 1.5);
        }
      }
      steer(qb, tx, ty, dt, { speedFrac: 0.96, arrive: false });
      integrate(qb, dt);
      state.ball.x = qb.x;
      state.ball.y = qb.y;
    } else {
      const distDrop = hypot(state.dropTarget.x - qb.x, state.dropTarget.y - qb.y);
      if (distDrop > 0.35 && state.t < state.drop.dur + 0.3) {
        steer(qb, state.dropTarget.x, state.dropTarget.y, dt, { speedFrac: state.drop.boot ? 0.85 : 0.72, arrive: true });
      } else {
        state.qbSet = true;
        brake(qb, dt);
      }
      qb.faceTarget = state.qbEyes ? { x: qb.x + cos(state.qbEyes.angle) * 10, y: qb.y + sin(state.qbEyes.angle) * 10 } : { x: qb.x, y: state.los + 12 };
      integrate(qb, dt);
      state.ball.x = qb.x;
      state.ball.y = qb.y;
    }
  } else {
    brake(qb, dt);
    integrate(qb, dt);
  }

  // 2. Step custom waypoint routes + record trail (needed by qb/js/sim/coverage.js delayedState).
  for (const r of state.receivers) {
    if (state.phase === "air" && state.ball.targetId === r.id && !state.ball.throwaway) {
      steer(r, state.ball.target.x, state.ball.target.y, dt, { speedFrac: 1.0, arrive: true });
    } else {
      stepCustomRoute(state, r, dt);
    }
    integrate(r, dt);
    recordTrail(r, state.t);
    contactStep(state, r);
  }

  // 3. Step pass blockers and pass rushers using qb/js/sim/rush.js.
  for (const b of state.blockers) {
    const bk = b.assignSpec?.block?.kind || "passPro";
    if (bk === "runDrive" || bk === "pullLead") {
      steer(b, b.x + (b.assignSpec?.block?.dir || 0) * 1.4, state.los + 3.2, dt, { speedFrac: 0.72, arrive: false });
      integrate(b, dt);
    } else {
      blockStep(state, b, dt);
      integrate(b, dt);
      // Pass-pro linemen keep legal pocket depth (never accidentally drifting >1 yd downfield).
      if (b.y > state.los + 0.8) {
        b.y = state.los + 0.8;
        if (b.vy > 0) b.vy = 0;
      }
    }
  }
  for (const d of state.defense) {
    if (d.rush) {
      rushStep(state, d, dt);
    } else {
      coverageStep(state, d, dt);
    }
    integrate(d, dt);
  }
  state.pressure = pressureRead(state);

  // 4. Check sack / scramble tackle.
  if (state.phase === "live") {
    for (const d of state.defense) {
      const dist = hypot(d.x - qb.x, d.y - qb.y);
      if (dist < (state.qbRunner ? TACKLE_DIST : SACK_DIST)) {
        const yards = Math.round((qb.y - state.los) * 10) / 10;
        if (state.qbRunner && qb.y >= state.los) {
          finishPlay(state, { kind: "scramble", yards, by: d.id, carrierId: qb.id, note: `${qb.label} scrambles for +${yards.toFixed(1)} yds (tackled by ${d.role}).` });
        } else {
          finishPlay(state, { kind: "sack", yards, by: d.id, note: `SACKED by ${d.role} for ${yards.toFixed(1)} yds.` });
        }
        return;
      }
    }
    if (state.qbRunner && qb.y >= GOAL_OPP) {
      const yards = Math.round((GOAL_OPP - state.los) * 10) / 10;
      finishPlay(state, { kind: "scramble", yards, td: true, carrierId: qb.id, note: `TOUCHDOWN! ${qb.label} scrambles in (${yards.toFixed(1)} yds).` });
      return;
    }
    if (state.qbRunner && (qb.x <= 0.4 || qb.x >= FIELD_WIDTH - 0.4)) {
      const yards = Math.round((qb.y - state.los) * 10) / 10;
      finishPlay(state, { kind: "scramble", yards, oob: true, carrierId: qb.id, note: `${qb.label} scrambles out of bounds (${yards >= 0 ? "+" : ""}${yards.toFixed(1)} yds).` });
      return;
    }
    // Let autonomous AI passer make read & throw decision.
    passerAiStep(state.passerAi, state);
    // Live pass legality check at release (e.g. Illegal Forward Pass past LOS or IMD).
    if (state.phase === "air" && !state.noFlags && !state.ball.throwaway) {
      const livePen = checkLivePassLegality(state, { passer: qb, targetY: state.ball.target.y });
      if (livePen) {
        state.livePenaltyPending = livePen;
      }
    }
  }

  // 5. Step ball flight & resolve catch via qb/js/sim/ball.js.
  if (state.phase === "air") {
    const flight = ballStep(state, dt);
    const mid = inFlightContest(state, state.rng);
    if (mid) {
      state.ball.state = "dead";
      if (mid.kind === "int") {
        finishPlay(state, { kind: "int", yards: 0, turnover: true, by: mid.by, note: `INTERCEPTED in flight by ${state.byId[mid.by]?.role || "defense"}!` });
      } else {
        finishPlay(state, { kind: "incomplete", yards: 0, by: mid.by, why: mid.kind, note: `Pass ${mid.kind} by ${state.byId[mid.by]?.role || "defense"}.` });
      }
      return;
    }
    if (flight === "arrived") {
      const res = resolveCatch(state, state.rng);
      if (res.kind === "complete" && res.rec) {
        if (!state.noFlags) {
          const touchPen = state.livePenaltyPending || checkLivePassLegality(state, { passer: qb, targetY: res.P.y, catcherId: res.rec.id });
          if (touchPen) {
            state.penalty = touchPen;
            finishPlay(state, {
              kind: "penalty",
              yards: -touchPen.yards,
              penalty: touchPen,
              penalties: [touchPen],
              note: `FLAG: ${touchPen.rule} (${touchPen.yards} yds) — ${touchPen.summary}`,
            });
            return;
          }
        }
        state.phase = "yac";
        state.carrier = res.rec.id;
        state.ball.state = "carried";
        state.ball.x = res.rec.x;
        state.ball.y = res.rec.y;
        state.yacStart = state.t;
        if (res.rec.y >= GOAL_OPP) {
          const yards = Math.round((GOAL_OPP - state.los) * 10) / 10;
          finishPlay(state, { kind: "complete", yards, td: true, carrierId: res.rec.id, note: `TOUCHDOWN! ${qb.label} to ${res.rec.label} (${yards.toFixed(1)} yds).` });
        }
      } else if (res.kind === "int") {
        state.ball.state = "dead";
        finishPlay(state, { kind: "int", yards: 0, turnover: true, by: res.def?.id || null, note: `INTERCEPTED by ${res.def?.role || "defense"}!` });
      } else {
        state.ball.state = "dead";
        const why = res.kind === "pbu" ? `broken up by ${res.def?.role || "defense"}` : res.why || "incomplete";
        finishPlay(state, { kind: "incomplete", yards: 0, by: res.def?.id || null, why, note: `Incomplete (${why}).` });
      }
    }
  }
}

// Live YAC after catch: carrier runs upfield avoiding nearest defenders, defense rallies to tackle.
function stepYac(state, dt) {
  const c = state.byId[state.carrier];
  if (!c) {
    finishPlay(state, { kind: "incomplete", yards: 0, note: "Play ended." });
    return;
  }
  let tx = c.x;
  let ty = GOAL_OPP + 2;
  for (const d of state.defense) {
    const dist = hypot(d.x - c.x, d.y - c.y);
    if (dist < 4.0 && d.y >= c.y - 0.5) {
      tx = clamp(c.x + (c.x >= d.x ? 3.2 : -3.2), 1.4, FIELD_WIDTH - 1.4);
    }
  }
  steer(c, tx, ty, dt, { speedFrac: 1.0, arrive: false });
  integrate(c, dt);
  state.ball.x = c.x;
  state.ball.y = c.y;

  // Teammates jog/escort toward nearest defender.
  for (const o of state.offense) {
    if (o.id === c.id) continue;
    if (o.pos === "WR" || o.pos === "TE" || o.pos === "RB") {
      let nearest = null;
      let bd = 6.5;
      for (const d of state.defense) {
        const dd = hypot(d.x - o.x, d.y - o.y);
        if (dd < bd) {
          bd = dd;
          nearest = d;
        }
      }
      if (nearest) {
        steer(o, nearest.x, nearest.y - 0.3, dt, { speedFrac: 0.78, arrive: false });
        if (bd < 1.15) nearest.blockedUntil = Math.max(nearest.blockedUntil || 0, state.t + 0.18);
      } else brake(o, dt);
    } else brake(o, dt);
    integrate(o, dt);
  }

  for (const d of state.defense) {
    const slowed = (d.blockedUntil || 0) > state.t;
    steer(d, c.x + c.vx * 0.25, c.y + c.vy * 0.25, dt, { speedFrac: slowed ? 0.35 : 0.98, arrive: false });
    integrate(d, dt);
    if (hypot(d.x - c.x, d.y - c.y) < TACKLE_DIST) {
      const yards = Math.round((c.y - state.los) * 10) / 10;
      const td = c.y >= GOAL_OPP;
      finishPlay(state, {
        kind: "complete",
        yards: td ? Math.round((GOAL_OPP - state.los) * 10) / 10 : yards,
        td,
        by: d.id,
        carrierId: c.id,
        note: td
          ? `TOUCHDOWN! ${state.qb.label} to ${c.label} (${(GOAL_OPP - state.los).toFixed(1)} yds).`
          : `COMPLETE to ${c.label} for ${yards >= 0 ? "+" : ""}${yards.toFixed(1)} yds (tackled by ${d.role}).`,
      });
      return;
    }
  }

  if (c.y >= GOAL_OPP) {
    const yards = Math.round((GOAL_OPP - state.los) * 10) / 10;
    finishPlay(state, { kind: "complete", yards, td: true, carrierId: c.id, note: `TOUCHDOWN! ${state.qb.label} to ${c.label} (${yards.toFixed(1)} yds).` });
  } else if (c.x <= 0.35 || c.x >= FIELD_WIDTH - 0.35) {
    const yards = Math.round((c.y - state.los) * 10) / 10;
    finishPlay(state, { kind: "complete", yards, oob: true, carrierId: c.id, note: `COMPLETE to ${c.label} out of bounds for ${yards >= 0 ? "+" : ""}${yards.toFixed(1)} yds.` });
  }
}

export function stepSandboxPlay(state, dt = DT) {
  if (state.phase === "dead") return true;
  state.tickCount += 1;

  if (state.phase === "presnap") {
    stepPresnap(state, dt);
  } else {
    state.t += dt;
    if (state.phase === "yac") {
      stepYac(state, dt);
    } else if (state.isRunPlay) {
      stepLiveRun(state, dt);
    } else {
      stepLivePass(state, dt);
    }
    if (state.phase !== "dead" && state.t >= MAX_PLAY_T) {
      const c = state.carrier ? state.byId[state.carrier] : state.qb;
      const yards = Math.round(((c ? c.y : state.los) - state.los) * 10) / 10;
      finishPlay(state, { kind: state.isRunPlay ? "run" : "complete", yards, note: `Whistle after ${yards >= 0 ? "+" : ""}${yards.toFixed(1)} yds.` });
    }
  }

  if (state.phase !== "dead" && state.tickCount % TAPE_STRIDE === 0) {
    captureFrame(state);
  }
  return state.phase === "dead";
}

export function runSandboxPlay(rawSpec, options = {}, maxTicks = 1200) {
  const state = createSandboxPlay(rawSpec, options);
  for (let i = 0; i < maxTicks && state.phase !== "dead"; i++) {
    stepSandboxPlay(state, DT);
  }
  return state;
}

export { COVERAGES };
