import { startSolid, solidStep } from "./solid.js";
import { feelPush, markStep } from "./route-run.js";
import { catchBodyStep, arriveCatch, savedPick, closeContest } from "./catch-body.js";
import { endSolid } from "./solid.js";
import { fakeEyes } from "./play-action.js";
import { fakeLanes } from "./fake-lane.js";
import { holdFakeRoute, planPlayAction, fakeStep, sellsFake, fakeAhead, biteStep } from "./play-action.js";
import { createRng } from "./rng.js";
import { keyAnswers } from "./key-answer.js";
import { keepsWorth, keepsWorthFree } from "./read-ladder.js";
import { trackCheck } from "./check-track.js";
import { clamp, lerp, angleDiff, rotateToward, pointSegment } from "./geom.js";
import { FIELD_WIDTH, GOAL_OPP, END_LINE_OWN, END_LINE_OPP } from "./field.js";
import { createPlayer, steer, moveDir, brake, integrate, recordTrail, speedOf, tiredLegs, takeBody, showTop, keepLegs, oldLegs, oldSteer, oldMoveDir, oldBrake, lendLegs, returnLegs, closeTime } from "./players.js";
import { WINDUP, SHIFT, onNewClock, timedDrop, firstRelease, planDrop, varyDrop, dropStep, rollStep, pocketStep } from "./play-clock.js";
import { refitDrop, fitDrop, planBeats, spreadSplits, leaveStep } from "./play-clock.js";
import { runsRoute, planRoute, runOn, runStep, routeAhead, trackBreaks, settleBreak, dropBreaks } from "./route-run.js";
import { startCover, COVER } from "./cover-move.js";
import { CONTACT, startContact, meetBall, takeCatch, carryStep, chaseStep, missed, startTackle, struggleStep } from "./contact.js";
import { startCarry, stepOut, downStep, tryTackle, forcedOut, spaceOut } from "./contact.js";
import { escortReturn } from "./carry-lanes.js";
import { trackBlocks } from "./pocket.js";
import { stickTo, unsquare, letBy } from "./screen-play.js";
import { shareMen, missedMan, trailFor } from "./screen-play.js";
import { startScreenPlay, runsScreenRoute, screenRouteAhead, takeScreen, screenCarryStep, screenHold, screenOdds, noteBlock, offBlock, mayTake, holdBlock, heldStep, closeOn, screenReach, escortTo, rallyTo, screenThreat, screenChase, slippedOut, letThrough, backStep, triggerOn, sniffOut } from "./screen-play.js";
import { screenLegs } from "./screen-rules.js";
import { heldOff } from "./pocket.js";
import { LINE_SPLIT, INLINE_TE } from "./field.js";
import { alignFront, narrow } from "./front.js";
import { planMesh, meshStep, meshDone } from "./mesh.js";
import { setBack, nameBack } from "./mesh.js";
import { planRun, fitStep, dropFit } from "./run-block.js";
import { lineKeeps, lineCaught, lineAfter, lineDown, planQuick, keepApart } from "./line-engine.js";
import { afterThrowKeeps, afterThrowCaught, afterThrowFoe, afterThrowStep } from "./line-late.js";
import { buildRoutePath, scrambleTarget, ROUTES, SIDELINE_OUTLET, SIDELINE_PAINT } from "./routes.js";
import { drillSpot } from "./route-free.js";
import { needsClockStop } from "./series.js";
import { snapKnown } from "./unseen.js";
import { studiedUntil } from "./unseen.js";
import { unwatched } from "./unseen.js";
import { killWord, codeFor, dummyCodes } from "./audible-codes.js";
import { runThrough, spaceRoutes, afterCatch, settleSlide, runReady } from "./route-run.js";
import { avoidPocket } from "./route-avoid.js";
import { fakeHolds, fakeBeaten } from "./after-catch.js";
import { pickWindow } from "./route-run.js";
import { planClear, liftClear, layClear } from "./presnap-clear.js";
import { FORMATIONS, CONCEPTS, DROPS, MOTION_WORD, ROLE_ORDER, alignFormation, resolveFormation, conceptRoutes, calledRoutes, motionMen, dropFor, buildCall } from "./offense.js";
import { COVERAGES, MIN_DEFENDER_GAP, numberReceivers, buildZones, defenseRoster, assignCoverage, separateDefenders, separateTellPaths, chooseShownShell, matchPersonnel, fakeRead, screenRead } from "./defense.js";
import { coverageStep, contactStep } from "./coverage.js";
import { nextWindow } from "./route-run.js";
import { initRush, rushStep, blockStep, pressureRead, assignProtection, reviewProtection, blockSkill } from "./rush.js";
import { launch, ballStep, inFlightContest, resolveCatch, throwSpeed, solveArc, ballHeightAt, MAX_AIR, runArm, runReach, throwFeel, meetSpot } from "./ball.js";
import { windUpBody, spillPick } from "./ball-body.js";
import { setArm, feelArm, feelZ } from "./ball.js";
import { READ, LEAD, pickThrow, raceTo, inLane, meetLead, bodyLead } from "./ball-read.js";
import { readsLanes, laneThrow, laneLead, laneContestFor, laneGlance, lanePressed, laneRecord, throughLane } from "./lane-read.js";
import { runOutlook, rollRun, runCall } from "./run-game.js";
import { freeDrop, freePulls, freeRiding, freeRide, freeSettle, freeBreak, freeResume, freeClears, freeAssist, freeLeave, freePlant, freeFace } from "./free-scramble.js";
import { hypot, atan2, cos, sin } from "./math.js";
import { bentLane } from "./free-scramble.js";
import { freeTuck } from "./free-scramble.js";
import { solidLanes, openLane, bendLane } from "./solid-scramble.js";
import { freeOn, freeReady, startFree, freeMove, freeBrake, freeTrack } from "./free-scramble.js";
import { freeDefenseTick, freeRush, freeCover, freeBlock, freeReceiver, freeDrillTarget, freeTackler, freeMiss, freeRally } from "./free-scramble-defense.js";
import { freeSlips, freeMissFrom, freeMissed, freeStruggle, freeClimb } from "./free-scramble-defense.js";
import { keepGather, keepReaches, keepStruggle } from "./free-scramble-defense.js";
import { SCREEN, lateBlocks, lateRisk, lateAim, lateNow, inLate, lateStep, optionMen, screenOption, calledScreenMan, screenRulesOn, isScreenRoute, startScreenRules, screenManStep, screenManAhead, screenLead, onTimeScreen, screenThrow, screenContact, judgeScreen, enforceScreen, screenRiskNow, screenCarry, screenBand } from "./screen-rules.js";
import { freeThrow, ridesRoll, trackFeet, pressThrow, freeGraded, offSchedule } from "./free-scramble-throw.js";
import { planRpo, rpoReader, planRpoRoute, rpoBackStep, rpoDone, rpoOutlook, rpoHolds, rpoQbStep, rpoRides, rpoKeepStep, rpoSells, rpoDefend, rpoChase, rpoPursue, rpoScreenTimes, rpoRallies, rpoRally, rpoTakes, rpoLine, rpoGives, rpoAsked, rpoHoldsEyes, rpoTurns, rpoTurnFrom } from "./rpo-run.js";

export const DT = 1 / 60;
const JERSEYS = { QB: 9, X: 11, Z: 13, H: 17, Y: 87, F: 85, RB: 28, LT: 71, LG: 66, C: 60, RG: 64, RT: 77, LE: 91, RE: 97, LDT: 93, RDT: 99, LCB: 24, RCB: 21, FS: 32, SS: 43, MIKE: 54, WILL: 50, SAM: 56, NB: 26, DIME: 38 };
// The play clock runs in real time while it isn't held (huddleFrozen). The
// pre-snap flow (app/call-flow.js) decides where it starts and when it holds.
export const LINE_CLOCK = 40;

export function createSnap(setup) {
  const rng = createRng(setup.seed ?? 1);
  const book = setup.book || null;
  const knobs = book ? bookKnobs(setup.knobs, book, setup.formationRepeat) : setup.knobs;
  const los = setup.los;
  const ballX = setup.ballX;
  const dir = setup.dir ?? 1;
  const state = {
    rng,
    // Calls at the line draw from dice of their own (a late call's bust, a
    // hard count's flinch, a dummy call heard as a check): a call that does
    // nothing leaves the snap's own dice, and the play, as they were.
    lineRng: createRng(`${setup.seed ?? 1}:line`),
    knobs,
    setup,
    book,
    // The game's snaps run the QB's eyes, drop and called motions for him;
    // the player only makes decisions. Bare engine setups stay manual.
    auto: !!setup.auto,
    los,
    ballX,
    dir,
    down: setup.down,
    togo: setup.togo,
    t: 0,
    phase: "presnap",
    playClock: setup.playClock ?? LINE_CLOCK,
    formation: setup.formation,
    concept: setup.concept,
    killConcept: setup.kill,
    killed: false,
    coverageKey: setup.coverage,
    events: [],
    offense: [],
    defense: [],
    byId: {},
    receivers: [],
    rushers: [],
    blockers: [],
    ball: { state: "held" },
    qbEyes: null,
    scramble: null,
    outsidePocket: false,
    qbDrift: 0,
    pocketCollapse: 0,
    shellTag: null,
    hardCounts: 0,
    motion: null,
    slide: setup.slide ?? -dir,
    result: null,
    pressure: { level: "clean", ttc: 9, angle: 0 },
    platform: "set",
    hotRoutes: {},
    keptIn: {},
    bustRoutes: {},
    // His calls at the line (PLAY_CALLS), each with the moment he made it
    // (`at`, the time since he set): an answer key made under them
    // (setup.callsMade, oracle.js) makes them at the same moments and plays
    // the same snap, a bust or a flinch they cause included.
    // `keyCalls`: the calls the key in `analysis` was made under (keyFits);
    // `keyUnderCalls`: whether that key is one made under them, not the
    // snap's own (answerRead).
    callsMade: [],
    keyCalls: [],
    keyUnderCalls: false,
    runCred: setup.runCredibility ?? knobs.runCredibility,
    stopClock: !!setup.stopClock,
  };
  // Offense
  // setup.alignment (off by default): custom formation/alignment for any
  // personnel grouping ({ personnel, shell, qb, condensed, backSide }).
  const formDef = resolveFormation(setup.formation, setup.alignment);
  state.formDef = formDef;
  const align = alignFormation(setup.alignment ? formDef : setup.formation, dir, ballX, los, { condensed: !!(setup.alignment ? formDef.condensed : book && book.condensed) });
  if (!setup.alignment && !setup.customPlay && !(book && book.condensed) && CONCEPTS[setup.concept]) spreadSplits(align, formDef, ballX, setup.seed, dropFor(setup.concept, setup.formation), CONCEPTS[setup.concept]);
  for (const a of align) {
    const pos = a.pos;
    const p = createPlayer({ id: `o_${a.label}`, side: "O", pos, role: a.role, label: a.label, x: a.x, y: a.y, num: JERSEYS[a.label], presnap: true });
    jitter(p, rng);
    p.home = { x: a.x, y: a.y };
    p.alignSide = a.side ?? 0;
    state.offense.push(p);
    state.byId[p.id] = p;
  }
  state.qb = state.byId.o_QB;
  showTop(state.qb, setup.qbSpeed ?? 8.0);
  // Defense
  // His grouping against theirs, on the down and distance and how much run he
  // expects (the snap's run read, the same one play-action is judged by).
  const personnel = setup.personnel || matchPersonnel(formDef.personnel, { down: setup.down, togo: setup.togo }, { runRead: setup.runCredibility });
  state.defPersonnel = personnel;
  const roster = defenseRoster(personnel);
  for (const r of roster) {
    const p = createPlayer({ id: `d_${r.role}`, side: "D", pos: r.pos, role: r.role, label: r.role, x: ballX, y: los + 5, num: JERSEYS[r.role], presnap: true });
    jitter(p, rng);
    state.defense.push(p);
    state.byId[p.id] = p;
  }
  state.weather = setup.weather || { kind: "clear", mph: 0, wind: { x: 0, y: 0 } };
  applyWeather(state);
  state.shownShell = setup.shownShell ?? chooseShownShell(setup.coverage, rng, knobs.disguiseRate);
  const callDef = COVERAGES[setup.coverage];
  if (!callDef.pressure && rng.chance(0.22)) state.stunt = { side: rng.chance(0.5) ? -1 : 1 };
  state.press = rng.chance(COVERAGES[setup.coverage].family === "C0" ? 0.7 : COVERAGES[setup.coverage].family === "C2" ? 0.35 : 0.25);
  setupDefense(state);
  applyConcept(state, setup.concept);
  for (const d of state.defense) {
    d.x = d.show.x;
    d.y = d.show.y;
  }
  // setup.tellAtSpawn (off by default): when a snap starts already at the line
  // below 20 s on the play clock, place defenders at their lattice tell spot
  // at spawn so the first tick at the line does not jump them there.
  if (setup.tellAtSpawn && state.playClock < 20) {
    const tick = tickOf(state.playClock);
    const tell = tellAt(state, tick * SNAP_TICK);
    state.tellTick = tick;
    state.tell = tell;
    if (tell > 0) {
      const items = state.defense.map((d) => {
        const at = tellSpot(state, d, tell);
        return { id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: at.x, y: at.y };
      });
      separateDefenders(items, { ballX: state.ballX, los: state.los });
      for (let i = 0; i < state.defense.length; i++) {
        state.defense[i].x = items[i].x;
        state.defense[i].y = items[i].y;
      }
    }
  }
  // Cadence: the snap count is part of the call. Loud road games go silent.
  state.silent = knobs.crowdNoise >= 0.7 && rng.chance(0.5);
  state.snapCount = state.silent ? 1 : setup.snapCount != null ? (setup.snapCount >= 2 ? 2 : 1) : rng.chance(0.6) ? 1 : 2;
  state.huts = 0;
  if (setup.slide === undefined) state.slide = autoSlide(state);
  // setup.protectionCalls (off by default): the QB points out the Mike and
  // sets the slide. The line blocks the four down linemen and the Mike; the
  // back takes the first rusher past that away from the slide. Until the QB
  // says otherwise the center's calls stand: the middle linebacker, and the
  // slide above.
  if (setup.protectionCalls) {
    state.mikeId = setup.mikeId || state.byId.d_MIKE.id;
    state.centerCalls = { mikeId: state.mikeId, slide: state.slide };
  }
  if (setup.lineup) applyLineup(state, setup.lineup);
  setBack(state);
  chooseMotion(state);
  state.audibles = audibleOptions(state);
  rebuildCall(state);
  predictProtection(state);
  return state;
}

// setup.lineup (off by default): who is on the field, by formation letter
// ("X", "Z", "RB"...). Each man: { speed, quick, hands, block, run, power,
// energy, num }. `run` scales what a back gains on a handoff (his vision) and
// `power` marks a short-yardage back.
// `speed` and `quick` scale his top speed and his acceleration and braking;
// `hands` adds to his catching; `block` scales how long he holds a rusher;
// `energy` (0 to 100) is how fresh he is: under 65 his legs go, under 55 he
// drops more. A man the lineup doesn't name plays as the engine's own.
const TIRED_HANDS = 55;
function applyLineup(state, lineup) {
  for (const p of state.offense) {
    const man = lineup[p.label];
    if (!man || p.pos === "OL" || p.pos === "QB") continue;
    const energy = man.energy ?? 100;
    p.attrs.speed *= man.speed ?? 1;
    p.attrs.accel *= man.quick ?? 1;
    p.attrs.decel *= man.quick ?? 1;
    p.attrs.hands = clamp(p.attrs.hands + (man.hands ?? 0) - (energy < TIRED_HANDS ? 0.03 : 0), 0.2, 0.97);
    p.fatigue = tiredLegs(energy);
    p.blockSkill = man.block ?? 1;
    p.runSkill = man.run ?? 1;
    p.power = !!man.power;
    p.energy = energy;
    if (man.num != null) p.num = man.num;
  }
}

// A playbook's modifiers on the base knobs.
function bookKnobs(knobs, book, formationRepeat) {
  const m = book.mods;
  return {
    ...knobs,
    rhythmWidth: knobs.rhythmWidth * (m.rhythmScale || 1),
    eyeBite: knobs.eyeBite * (m.eyePull || 1),
    defReact: formationRepeat && m.formationRepeat ? knobs.defReact * (1 - m.formationRepeat) : knobs.defReact,
  };
}

// Yards after the catch: crossers caught in stride keep their speed in a
// book built on them.
const CROSSERS = new Set(["deepCross", "shallow", "dig", "daggerDig", "meshHigh", "meshLow", "glance", "slant"]);
function yacBoost(state, c) {
  const m = state.book ? state.book.mods.yacMultiplier || 1 : 1;
  if (m === 1 || !CROSSERS.has(c.routeKey)) return 1;
  return Math.min(1.1, 1 + (m - 1) * 0.5);
}

// The center sets the slide toward the heavier side of the box, the way a
// line declares its own protection.
function autoSlide(state) {
  let left = 0;
  let right = 0;
  for (const d of state.defense) {
    const depth = d.y - state.los;
    const dx = d.x - state.ballX;
    if (depth > 5.5 || Math.abs(dx) > 9) continue;
    // Walked out over a man split out of the box (or free safety manned off the
    // ball on an inline tight end): not a box defender.
    const a = d.ai.assign;
    if (a.t === "man" && (a.pickup || d.pos === "S" || d.pos === "LB") && state.byId[a.targetId] && (Math.abs(state.byId[a.targetId].x - state.ballX) > 4.5 || (d.role === "FS" && depth >= 4.5))) continue;
    const w = d.pos === "DL" || d.pos === "EDGE" ? 1 : 1.2;
    if (dx < 0) left += w;
    else right += w;
  }
  if (Math.abs(left - right) < 0.5) return -state.dir;
  return left > right ? -1 : 1;
}

// The call's own pre-snap movement: a shift (shift-system books) first, then
// the called motion.
const SHIFT_AT = 0.3;
const MOTION_AT = 0.6;
// One press, one throw: the ball type comes from the route and the moment.
export function autoThrowType(state, r) {
  if (state.solid && readsLanes(state)) return laneThrow(state, r, pickThrow(state, r, 1.2 + SHIFT), LANE_HOW);
  if (state.physics === 2) return pickThrow(state, r, 1.2 + SHIFT);
  const depth = r.route ? Math.max(...r.route.pts.map((p) => p.y - state.los)) : 5;
  const key = r.route ? r.route.key : "";
  if (["go", "fade", "wheel"].includes(key)) return "lob";
  // A bubble is snapped out to the flat before the defense can get there;
  // screens behind the rush are floated over it.
  if (key === "bubble") return "bullet";
  if (["swing", "tunnel", "screen"].includes(key)) return "touch";
  if (["corner", "post", "bendSeam", "seam"].includes(key) && depth > 15 && state.t > 1.2) return "touch";
  return "bullet";
}

// A shift-system book runs its shift check (bark, set pause, coverage reveal)
// only when a man actually shifts on the play.
function shiftSystem(state) {
  if (!state.book || !state.book.mechanics.includes("shiftSystem")) return false;
  return !!(state.motionMan && state.motionType === "shift");
}

export function readyToSnap(state) {
  return callReady(state);
}

const SHIFT_SET_TIME = 1.0;
const MOTION_SET_TIME = 0.6;

function callReady(state) {
  if (shiftSystem(state) && !state.shifts) return false;
  if (state.shiftT !== undefined && state.t - state.shiftT < SHIFT_SET_TIME) return false;
  if (!state.motionMan) return true;
  const m = state.motion;
  if (!m) return false;
  if (m.done) {
    if (m.type === "jet") return true;
    const realigning = !!(state.realign && state.realign.active) && state.playClock > 1.5;
    const hold = m.type === "shift" ? SHIFT_SET_TIME : MOTION_SET_TIME;
    return m.doneT !== undefined && state.t - m.doneT >= hold && !realigning;
  }
  // Jet motion is snapped with him on the move, as he crosses the ball.
  const p = state.byId[m.id];
  return m.type === "jet" && Math.abs(p.x - state.ballX) < 3;
}

function runCalledMovement(state) {
  if (!state.auto || !state.atLine) return;
  const since = state.t - state.atLineT;
  if (shiftSystem(state) && !state.shifts && since >= SHIFT_AT) presnapCommand(state, { type: "shift" });
  const shiftDone = state.shiftT === undefined || state.t - state.shiftT >= SHIFT_SET_TIME;
  if (state.motionMan && !state.motion && shiftDone && since >= MOTION_AT) startMotion(state);
  if (state.queuedHuts && callReady(state)) {
    state.queuedHuts -= 1;
    presnapCommand(state, { type: "hut" });
  }
}

function rebuildCall(state) {
  if (!FORMATIONS[state.formation] || !CONCEPTS[state.concept] || (state.killConcept && !CONCEPTS[state.killConcept])) {
    state.call = [];
    return;
  }
  const mm = state.motionMan ? state.byId[state.motionMan] : null;
  const term = state.setup.terminology;
  const book = state.book && (!term || term === "book") ? state.book : null;
  const kept = state.maxProtect || Object.values(state.keptIn || {}).some(Boolean);
  let routes = state.calledRoutes ? state.routeMap : null;
  if (kept) {
    routes = { ...(routes || conceptRoutes(state.concept, state.formation)) };
    for (const p of state.offense) if (p.role && p.routeKey === "block") routes[p.role] = "block";
  }
  const hasShift = !!(mm && state.motionType === "shift");
  // (The RPO's name doesn't say who has the bubble.)
  const option = screenRulesOn(state) && state.concept === "rpo" ? optionMen(Object.entries(routes || conceptRoutes(state.concept, state.formation)).map(([id, key]) => ({ id, key })), CONCEPTS.rpo.reads) : null;
  state.call = buildCall({ routes, formation: state.formation, dir: state.dir, concept: state.concept, kill: state.killConcept, slide: state.slide, motion: mm ? { label: mm.label, type: state.motionType } : null, shift: hasShift, count: state.silent ? "silent" : state.snapCount, killed: state.killed, audibled: !!state.audibled, system: term && term !== "book" ? term : "westCoast", book, full: !!state.setup.fullCall, ...(option && option.men.length ? { option } : null) });
  nameBack(state);
}

// Rain costs grip; snow costs footing on cuts and some grip.
function applyWeather(state) {
  const w = state.weather.kind;
  for (const p of [...state.offense, ...state.defense]) {
    if (w === "rain") p.attrs.hands -= 0.07;
    if (w === "snow") {
      p.attrs.hands -= 0.04;
      p.attrs.decel *= 0.85;
      p.attrs.accel *= 0.92;
    }
  }
}

function jitter(p, rng) {
  const a = p.attrs;
  a.speed *= 1 + rng.gauss(0, 0.025);
  a.hands = clamp(a.hands + rng.gauss(0, 0.04), 0.2, 0.97);
  a.cover = clamp(0.72 + rng.gauss(0, 0.08), 0.45, 0.95);
}

function setupDefense(state) {
  const numbering = numberReceivers(state.offense, state.ballX);
  state.numbering = numbering;
  state.zones = buildZones(state.ballX, numbering.strong);
  const roster = state.defense.map((d) => ({ role: d.role, pos: d.pos, id: d.id }));
  const assigns = assignCoverage(state.coverageKey, roster, numbering);
  const call = COVERAGES[state.coverageKey];
  const disguised = state.shownShell !== call.shell;
  state.disguised = disguised;
  for (const d of state.defense) {
    const a = assigns[d.role];
    const truePos = alignFront(d.role, d.pos, call.shell, a, numbering, state.ballX, state.los, state.press);
    const showPos = alignFront(d.role, d.pos, state.shownShell, a, numbering, state.ballX, state.los, state.press && !disguised);
    d.ai = {
      assign: a,
      react: (0.3 - 0.15 * d.attrs.cover) * state.knobs.defReact,
      ballReact: (0.26 + state.rng.range(-0.04, 0.06)) * state.knobs.defReact,
      bias: state.rng.range(-0.6, 0.6),
      eyeTrust: d.pos === "S" ? 1 : d.pos === "LB" ? 0.85 : 0.45,
      expand: state.rng.next(),
      rotateDelay: 0,
    };
    d.show = showPos;
    d.truePre = truePos;
  }
  const showItems = state.defense.map((d) => ({ id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: d.show.x, y: d.show.y }));
  const trueItems = state.defense.map((d) => ({ id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: d.truePre.x, y: d.truePre.y }));
  separateDefenders(showItems, { ballX: state.ballX, los: state.los });
  separateDefenders(trueItems, { ballX: state.ballX, los: state.los });
  for (let i = 0; i < state.defense.length; i++) {
    state.defense[i].show = { x: showItems[i].x, y: showItems[i].y };
    state.defense[i].truePre = { x: trueItems[i].x, y: trueItems[i].y };
  }
  if (disguised) separateTellPaths(state.defense, { ballX: state.ballX, los: state.los, fake: !!call.fake });
}

const CUSTOM_NON_READ = new Set(["block", "mesh", "stalk"]);

function customDropKey(cp, qb) {
  if (cp.drop && DROPS[cp.drop]) return cp.drop;
  const gun = qb !== "center";
  switch (cp.family) {
    case "run":
      return "handoff";
    case "rpo":
      return "rpo";
    case "screen":
      return "screenDrift";
    case "boot":
      return "paBoot";
    case "pa":
      return "paShot";
    case "quick":
      return gun ? "gun1" : "uc3";
    case "shot":
      return gun ? "gun5" : "uc7";
    default:
      return gun ? "gun3" : "uc5";
  }
}

// Concept → routes, reads, drop and hot receiver, keyed to the current alignment.
function applyConcept(state, conceptKey) {
  state.concept = conceptKey;
  const su = state.setup;
  const form = state.formDef || FORMATIONS[state.formation];
  // setup.customPlay (off by default): a custom-built play with per-role
  // routes, optional routeMods ({ depth, side }), drop/family, read order
  // and hot receiver. Applies to the called play; killing/audibling falls back
  // cleanly to named CONCEPTS.
  if (su.customPlay && conceptKey === su.concept) {
    const cp = su.customPlay;
    state.playDef = cp;
    const routeMap = {};
    for (const sk of form.skill) {
      const rk = cp.routes && cp.routes[sk.role];
      routeMap[sk.role] = rk && ROUTES[rk] ? rk : "checkdown";
    }
    if (su.protection === "max") {
      if (routeMap.rb && routeMap.rb !== "block" && routeMap.rb !== "mesh") routeMap.rb = "block";
      const te = ["f2", "b2", "f3"].map((role) => form.skill.find((s) => s.role === role)).find((s) => s && s.pos === "TE" && s.align === "inline" && routeMap[s.role] !== "block");
      if (te) routeMap[te.role] = "block";
    } else if (su.protection === "scat" && routeMap.rb === "checkdown") {
      routeMap.rb = "swing";
    } else if (su.protection === "check") {
      const kept = (pos) => form.skill.find((s) => s.pos === pos && routeMap[s.role] === "block");
      const man = kept("RB") || kept("FB");
      if (man) routeMap[man.role] = "checkdown";
    }
    let first = null;
    if (su.tag && routeMap[su.tag.role] && !CUSTOM_NON_READ.has(routeMap[su.tag.role]) && ROUTES[su.tag.route]) {
      routeMap[su.tag.role] = su.tag.route;
      first = su.tag.role;
    }
    state.routeMap = routeMap;
    state.calledRoutes = true;
    state.dropKey = fitDrop(customDropKey(cp, form.qb), cp);
    state.drop = timedDrop(state.dropKey, DROPS[state.dropKey], form.qb, cp);
    const blind = state.book ? state.book.mods.paBlindSec || 0 : 0;
    if (blind && state.drop.fake) state.drop = { ...state.drop, fake: state.drop.fake + blind, setTime: state.drop.setTime + blind };
    state.reads = [];
    const byRole = {};
    for (const p of state.offense) if (p.role && p.role !== "ol" && p.role !== "qb") byRole[p.role] = p;
    state.byRole = byRole;
    state.tagId = first && byRole[first] ? byRole[first].id : null;
    const baseOrder = Array.isArray(cp.reads) && cp.reads.length ? cp.reads : ROLE_ORDER;
    const order = first ? [first, ...baseOrder.filter((r) => r !== first)] : baseOrder;
    const seen = new Set();
    for (const role of order) {
      if (seen.has(role)) continue;
      seen.add(role);
      const p = byRole[role];
      if (p && !CUSTOM_NON_READ.has(routeMap[role])) state.reads.push({ id: p.id, n: state.reads.length + 1, role });
    }
    for (const p of Object.values(byRole)) {
      const key = state.hotRoutes[p.id] || routeMap[p.role] || "checkdown";
      p.routeKey = key;
      p.routeMod = cp.routeMods && cp.routeMods[p.role] ? cp.routeMods[p.role] : null;
      p.readNum = state.reads.find((r) => r.id === p.id)?.n ?? null;
    }
    const hot = cp.hot ? byRole[cp.hot] : null;
    state.hotId = hot && !CUSTOM_NON_READ.has(routeMap[cp.hot]) ? hot.id : state.reads[0]?.id;
    const mm = byRole.b2 && byRole.b2.pos !== "TE" && byRole.b2.pos !== "FB" ? byRole.b2 : byRole.f2 && byRole.f2.pos === "WR" ? byRole.f2 : null;
    if (state.motionMan === undefined) state.motionMan = mm ? mm.id : null;
    return;
  }
  const c = CONCEPTS[conceptKey];
  state.playDef = c;
  // setup.protection and setup.tag (off by default): the call's protection
  // ("max", "scat" or "check") and tag ({ role, route }) change the play
  // that was called, not the one it is killed to.
  const formRef = su.alignment ? form : state.formation;
  const asCalled = conceptKey === su.concept && (su.protection || su.tag) ? calledRoutes(conceptKey, formRef, { protection: su.protection, tag: su.tag }) : null;
  const routeMap = asCalled ? asCalled.routes : conceptRoutes(conceptKey, formRef);
  state.routeMap = routeMap;
  state.calledRoutes = !!asCalled;
  state.dropKey = refitDrop(conceptKey, dropFor(conceptKey, formRef), c);
  state.drop = timedDrop(state.dropKey, DROPS[state.dropKey], form.qb, c);
  // Long fakes: the play-action holds longer, and so does the QB's back to the defense.
  const blind = state.book ? state.book.mods.paBlindSec || 0 : 0;
  if (blind && state.drop.fake) state.drop = { ...state.drop, fake: state.drop.fake + blind, setTime: state.drop.setTime + blind };
  state.reads = [];
  const byRole = {};
  for (const p of state.offense) if (p.role && p.role !== "ol" && p.role !== "qb") byRole[p.role] = p;
  state.byRole = byRole;
  // A tagged man is the first look; the concept's progression follows.
  const first = asCalled ? asCalled.first : null;
  state.tagId = first && byRole[first] ? byRole[first].id : null;
  for (const role of first ? [first, ...c.reads.filter((r) => r !== first)] : c.reads) {
    const p = byRole[role];
    if (p && routeMap[role] !== "block" && routeMap[role] !== "mesh") state.reads.push({ id: p.id, n: state.reads.length + 1, role });
  }
  // A back on a called check-release is the last look.
  const outlet = asCalled ? asCalled.outlet : null;
  if (outlet && byRole[outlet] && !state.reads.some((r) => r.role === outlet)) state.reads.push({ id: byRole[outlet].id, n: state.reads.length + 1, role: outlet });
  for (const p of Object.values(byRole)) {
    const key = state.hotRoutes[p.id] || routeMap[p.role] || "checkdown";
    p.routeKey = key;
    p.routeMod = null;
    p.readNum = state.reads.find((r) => r.id === p.id)?.n ?? null;
  }
  const hot = byRole[c.hot];
  state.hotId = hot && routeMap[c.hot] !== "block" ? hot.id : state.reads[0]?.id;
  // Motion candidate: the inside backside receiver if there is one.
  const mm = byRole.b2 && byRole.b2.pos !== "TE" && byRole.b2.pos !== "FB" ? byRole.b2 : byRole.f2 && byRole.f2.pos === "WR" ? byRole.f2 : null;
  if (state.motionMan === undefined) state.motionMan = mm ? mm.id : null;
}

// The protection the quarterback set at the line (max protect, a back or
// tight end kept in) belongs to the protection, not the routes: it stands
// when the routes are dealt again, after a shift or motion, a kill or an
// audible, the way the line's own calls do. The men kept in block and come
// out of the progression.
function keepLineCalls(state) {
  const kept = state.offense.filter((p) => (state.maxProtect && (p.pos === "RB" || p.pos === "TE" || p.pos === "FB")) || (state.keptIn || {})[p.id]);
  for (const p of kept) {
    p.routeKey = "block";
    p.readNum = null;
  }
  const ids = new Set(kept.map((p) => p.id));
  state.reads = state.reads.filter((r) => !ids.has(r.id));
  // A man who missed a late call keeps running what he thought it was.
  for (const [id, route] of Object.entries(state.bustRoutes || {})) if (!ids.has(id)) state.byId[id].routeKey = route;
}

// The play changed at the line (a kill, an audible): the new play's routes
// replace the old one's, hot routes included. The protection stands.
function dealNewPlay(state) {
  state.hotRoutes = {};
  state.bustRoutes = {};
  // (The mark goes with the busted route: on the new play he runs his own.)
  if (state.busted) {
    state.busted = null;
    state.bustWhy = null;
    // (So a good check after a busted huddle call pays what any check pays.)
    if (state.huddleBust) state.huddleBust = null;
    for (const p of state.offense) p.busted = false;
  }
  for (const p of state.offense) p.hotRouted = false;
  applyConcept(state, state.concept);
  keepLineCalls(state);
}

function predictProtection(state) {
  // Pre-snap: who looks like a rusher right now, and would he be blocked?
  const blockers = protectionBlockers(state);
  // Potential rushers: the line, plus anyone walked up inside the box. Press
  // corners and slot defenders out wide are covering, not coming.
  const tackles = state.offense.filter((p) => p.label === "LT" || p.label === "RT");
  const lo = Math.min(...tackles.map((p) => narrow(p.x, state.ballX))) - 1.5;
  const hi = Math.max(...tackles.map((p) => narrow(p.x, state.ballX))) + 1.5;
  const looks = state.defense.filter((d) => d.pos === "DL" || d.pos === "EDGE" || (d.y - state.los < 2.6 && narrow(d.x, state.ballX) > lo && narrow(d.x, state.ballX) < hi));
  const prot = assignProtection(blockers, looks, state.slide, state.ballX, countedDefenders(state));
  state.predictedFree = prot.free;
}

const onTheLine = (d) => d.pos === "DL" || d.pos === "EDGE";

// The protectionCalls option: the men the five linemen count as theirs.
function countedDefenders(state) {
  if (!state.setup.protectionCalls) return null;
  return new Set([...state.defense.filter(onTheLine).map((d) => d.id), state.mikeId]);
}

// Who the QB can point out as the Mike: every linebacker, and any defensive
// back walked up near the box. Left to right.
export function mikeCandidates(state) {
  return state.defense.filter((d) => !onTheLine(d) && (d.pos === "LB" || (d.y - state.los < 7 && Math.abs(d.x - state.ballX) < 12))).sort((a, b) => a.x - b.x);
}

// Who would block whom if the ball were snapped now (a key: equal keys are
// the same protection).
export function protectionLook(state) {
  const rushers = state.defense.filter((d) => d.ai.assign.t === "rush");
  const prot = assignProtection(protectionBlockers(state), rushers, state.slide, state.ballX, countedDefenders(state));
  return `${[...prot.byRusher].map(([r, b]) => `${r}:${b}`).sort().join(" ")}|${[...prot.free].sort().join(",")}`;
}

function protectionBlockers(state) {
  return state.offense.filter((p) => p.pos === "OL" || p.routeKey === "block" || p.routeKey === "checkdown");
}

// ---------------------------------------------------------------- commands

export function command(state, cmd) {
  if (state.phase === "presnap") {
    const ok = presnapCommand(state, cmd);
    // (Max protect is kept as what it left him in, `on`: replayed, it sets that.)
    if (ok && isPlayCall(state.setup, cmd.type)) state.callsMade.push({ ...cmd, ...(cmd.type === "maxProtect" ? { on: state.maxProtect } : null), at: state.atLine || cmd.type !== "bust" ? state.t : 0 });
    return ok;
  }
  if (state.phase === "live") return liveCommand(state, cmd);
  return false;
}

// Calls at the line that change the play, the protection or the snap's dice
// (a hard count and a dummy call draw from them, and can bust a route or show
// the defense's hand). A look or a hut doesn't.
// `bust` is a call the huddle heard wrong (the recall huddle): the man and
// the route he runs instead, so a key is made for the play as it is run.
export const PLAY_CALLS = new Set(["kill", "audible", "hotRoute", "protect", "maxProtect", "hardCount", "dummy", "bust"]);
// The same in every game. With the protectionCalls option (first person) the
// quarterback sets the line himself: his Mike and slide are no play calls
// (judged against the key's own calls, grading.js madeKeyCalls), but max
// protect is: it takes men out of their routes, so a key is made under it
// unless the key in force already asked for it (snap-flow.js keyUnderCalls).
export const isPlayCall = (setup, type) => PLAY_CALLS.has(type);

// Whether the answer key in `state.analysis` is the key for the snap as he
// ran it: made under the same play calls at the line (keyCalls, which the
// game sets when a key under his calls is in, or when his calls change
// nothing). One rule for every game. With the protectionCalls option (first
// person) his Mike and slide are no part of it: they are judged against the
// key's own calls by the grade (isPlayCall).
// Over a key that asked for max protect his own presses of it are no part of
// it, however he leaves it: whether he made the key's call is the grade's
// to judge (grading.js madeKeyCalls).
export function keyFits(state) {
  const an = state.analysis;
  if (!an) return false;
  const set = state.setKey && an === state.setKey.inMotion ? state.setKey : an;
  return JSON.stringify(callsFor(set, state.keyCalls)) === JSON.stringify(callsFor(set, state.callsMade));
}

// His play calls as the key `an` is held to them: less max protect where it
// asked for max protect.
export function callsFor(an, calls) {
  return an && an.calls && an.calls.protection === "max" ? calls.filter((c) => c.type !== "maxProtect") : calls;
}

// The answers of the key in force (key-answer.js keyAnswers): the one place
// that says whether a key has one (the no-pick rule, the grade, the card and
// the day's best possible read it). Every key in force is held to the
// Daily's own tests: the snap's own key and its in-motion key in full, a key
// made under his calls at the line without `beaten`, and with a second answer
// when another read beat its first.
export function answerReads(state) {
  if (!keyFits(state)) return [];
  return keyAnswers(state.analysis, { atTheLine: state.keyUnderCalls });
}
// The first of them, or null, for what needs one man.
export function answerRead(state) {
  return answerReads(state)[0] || null;
}

function presnapCommand(state, cmd) {
  switch (cmd.type) {
    case "snap":
      snap(state);
      return true;
    case "set":
      // The QB is at the line: called shifts and motions start from here.
      if (!state.atLine) {
        state.atLine = true;
        // The clock at the line starts here, however long the huddle took,
        // so what follows is the same step for step as the answer key's.
        const t0 = state.t;
        state.t = 0;
        state.atLineT = 0;
        if (state.qbEyes) state.qbEyes.since -= t0;
        if (state.lastLook) state.lastLook.t -= t0;
      }
      return true;
    case "hut": {
      // A called shift or motion runs before the ball is snapped; huts
      // pressed early wait for it.
      if (state.auto && !callReady(state)) {
        if (!state.atLine) presnapCommand(state, { type: "set" });
        state.queuedHuts = (state.queuedHuts || 0) + 1;
        return true;
      }
      // Each Space is a "hut". The ball comes on the called count.
      state.huts += 1;
      if (state.huts >= state.snapCount) {
        snap(state);
        return true;
      }
      log(state, "hut", "Hut!");
      state.playClock -= 0.5;
      return true;
    }
    case "kill": {
      if (state.killed) return false;
      state.killed = true;
      const late = state.playClock < 3;
      [state.concept, state.killConcept] = [state.killConcept, state.concept];
      dealNewPlay(state);
      if (late && state.lineRng.chance(0.35 * state.knobs.bustRate)) {
        const victims = state.reads.filter((r) => r.role !== "rb");
        const v = state.lineRng.pick(victims);
        if (v) {
          const p = state.byId[v.id];
          const old = conceptRoutes(state.killConcept, state.formation)[p.role];
          if (old) bust(state, p.id, old, "the kill came too late");
        }
      }
      rebuildCall(state);
      state.playClock -= 1.2;
      // Only the kill word: the play it flips to was called in the huddle.
      const kw = killWord(state.book && state.book.id);
      log(state, "kill", `${kw}, ${kw.toLowerCase()}!`);
      predictProtection(state);
      return true;
    }
    case "shell":
      state.shellTag = cmd.value;
      return true;
    case "audible": {
      if (state.audibled || !CONCEPTS[cmd.concept]) return false;
      const late = state.playClock < 3;
      state.audibled = cmd.concept;
      state.concept = cmd.concept;
      dealNewPlay(state);
      state.playClock -= 2;
      if (late && state.lineRng.chance(0.45 * state.knobs.bustRate)) bustRandom(state, "the audible came too late");
      rebuildCall(state);
      predictProtection(state);
      // The code, never the play: the offense learned what it means.
      state.audibleCode = codeFor(state.book && state.book.id, cmd.concept) || dummyPick(state);
      log(state, "audible", `${state.audibleCode}! ${state.audibleCode}!`);
      return true;
    }
    case "shift": {
      // Shift system: the offense re-sets and the defense has to re-check.
      // Their real look shows while they do; every extra shift risks a flag.
      if (!shiftSystem(state) || state.shifts) return false;
      state.shifts = 1;
      state.shiftT = state.t;
      log(state, "shift", "Shift!");
      state.revealUntil = state.t + 1.1;
      return true;
    }
    case "dummy": {
      // A dummy call: sometimes the defense flinches into its real look; in a
      // loud building your own guy might hear it as a change.
      state.dummies = (state.dummies || 0) + 1;
      state.playClock -= 1;
      const fresh = state.dummies === 1 ? 1 : 0.3;
      // A spare code, said exactly like a live one.
      const dc = dummyPick(state);
      log(state, "dummy", `${dc}! ${dc}!`);
      if (state.lineRng.chance(state.knobs.crowdNoise * 0.06)) bustRandom(state, "he heard the dummy as a real check");
      else if (state.lineRng.chance(0.45 * fresh)) {
        state.revealUntil = state.t + 1.6;
        log(state, "reveal", "They reset.");
      }
      return true;
    }
    case "motion":
      if (state.motion || !state.motionMan) return false;
      startMotion(state);
      return true;
    case "hardCount":
      hardCount(state);
      return true;
    case "slide":
      state.slide = cmd.value;
      predictProtection(state);
      rebuildCall(state);
      if (state.setup.protectionCalls) log(state, "slide", state.slide < 0 ? "Lion! Lion!" : "Ram! Ram!");
      return true;
    case "mike": {
      // Declaring the Mike slides the line toward him; the back takes the other side.
      const d = state.byId[cmd.id];
      if (!d || (state.setup.protectionCalls && (d.side !== "D" || onTheLine(d)))) return false;
      state.mikeId = d.id;
      state.slide = d.x < state.ballX ? -1 : 1;
      rebuildCall(state);
      predictProtection(state);
      log(state, "mike", `"${d.num || d.role} is the Mike!" Slide ${state.slide < 0 ? "left" : "right"}.`);
      return true;
    }
    case "hotRoute": {
      const p = state.byId[cmd.id];
      if (!p || !ROUTES[cmd.route]) return false;
      state.hotRoutes[p.id] = cmd.route;
      p.routeKey = cmd.route;
      p.hotRouted = true;
      return true;
    }
    case "bust": {
      const p = state.byId[cmd.id];
      if (!p || p.side !== "O" || !ROUTES[cmd.route]) return false;
      p.routeKey = cmd.route;
      p.busted = true;
      state.bustRoutes = { ...state.bustRoutes, [p.id]: cmd.route };
      state.busted = p.id;
      state.huddleBust = p.id;
      return true;
    }
    case "protect": {
      // Keep a back or tight end in to block (adds a blocker, loses a receiver).
      const p = state.byId[cmd.id];
      if (!p || !(p.pos === "RB" || p.pos === "TE" || p.pos === "FB")) return false;
      const keep = p.routeKey !== "block";
      state.keptIn = { ...state.keptIn, [p.id]: keep };
      if (!keep) delete state.keptIn[p.id];
      applyConcept(state, state.concept);
      keepLineCalls(state);
      rebuildCall(state);
      predictProtection(state);
      return true;
    }
    case "maxProtect": {
      // Keep every back and tight end in: two more blockers, two fewer receivers.
      const backs = state.offense.filter((p) => p.pos === "RB" || p.pos === "TE" || p.pos === "FB");
      if (!backs.length) return false;
      // (A key made under his calls sets what he left it at: `on`.)
      const on = cmd.on ?? !state.maxProtect;
      if (on === state.maxProtect) return false;
      state.maxProtect = on;
      applyConcept(state, state.concept);
      keepLineCalls(state);
      rebuildCall(state);
      predictProtection(state);
      log(state, "mike", on ? "Max protect: backs and tight ends stay in." : "Back to the called protection.");
      return true;
    }
    case "look":
      setEyes(state, cmd);
      return true;
    default:
      return false;
  }
}

function bustRandom(state, why) {
  const victims = state.offense.filter((p) => p.readNum && p.pos !== "RB");
  const v = state.lineRng.pick(victims);
  if (!v) return;
  const wrong = ["go", "hitch", "slant", "out"].filter((k) => k !== v.routeKey);
  bust(state, v.id, state.lineRng.pick(wrong), why);
}

// A man runs `route` instead of his own: he missed a late call, or heard
// something that wasn't one. The snap is marked (state.busted) for the card.
function bust(state, id, route, why) {
  const p = state.byId[id];
  p.routeKey = route;
  p.busted = true;
  state.bustRoutes = { ...state.bustRoutes, [id]: route };
  state.busted = id;
  state.bustWhy = why;
  log(state, "reveal", `${p.label} didn't get it: ${why}.`);
}

function hardCount(state) {
  if (state.silent) {
    log(state, "bark", "Silent count: no hard counts on the road.");
    return;
  }
  state.hardCounts += 1;
  state.playClock -= 1.5;
  // Only the first hard count can fool them into showing their hand; after
  // that they're waiting for it. It never draws a flag.
  const fresh = state.hardCounts === 1 ? 1 : 0;
  const aggressive = COVERAGES[state.coverageKey].pressure ? 1.3 : 1;
  const bonus = 1 + (state.book ? state.book.mods.hardCountBonus || 0 : 0);
  log(state, "hardCount", state.lineRng.pick(["Blue 80! Blue 80! HUT!", "Green 19! Green 19... HUT-HUT!", "Black 42... SET-HUT!"]));
  if (state.lineRng.chance(Math.min(0.95, 0.55 * fresh * aggressive * bonus))) {
    state.revealed = Math.max(state.revealed || 0, 0.8);
    log(state, "reveal", "They flinched.");
  }
}

// The audible wheel: four plays this formation can run, ordered for the
// situation, never the called play or its kill.
function audibleOptions(state) {
  const f = state.formDef || FORMATIONS[state.formation];
  const hasBack = f.skill.some((sk) => sk.role === "rb");
  const pool = ["slantFlat", "stick", "smash", "verts", "curlFlat", "mesh", "flood", "drive", "dagger", "yCross", "rpo"].filter((k) => k !== state.concept && k !== state.killConcept && (k !== "rpo" || hasBack));
  const short = state.togo <= 4;
  const long = state.togo >= 8;
  const score = (k) => {
    const c = CONCEPTS[k];
    let v = state.rng.next() * 0.6;
    if (short && c.family === "quick") v += 1;
    if (long && (c.family === "dropback" || c.family === "shot")) v += 1;
    if (state.down === 1 && k === "rpo") v += 0.6;
    return v;
  };
  return pool.map((k) => [k, score(k)]).sort((a, b) => b[1] - a[1]).slice(0, 4).map(([k]) => k);
}

// A dead code from the playbook's list: it sounds like a live check.
function dummyPick(state) {
  return state.lineRng.pick(dummyCodes(state.book && state.book.id));
}

// Motion types. The called one runs when you press M.
function chooseMotion(state) {
  // setup.motion (off by default): the call names its motion, { type, role },
  // or null for none. `role` is who goes; left out, it's the formation's
  // motion man (or its shifting tight end).
  const called = state.setup.motion;
  if (called !== undefined) {
    const type = called && MOTION_WORD[called.type] ? called.type : null;
    let who = null;
    if (type) {
      const men = motionMen(state.formDef || state.formation);
      const role = called.role || (type === "shift" ? men.shift : men.motion)?.role;
      who = role ? state.byRole[role] || null : null;
    }
    state.motionMan = who ? who.id : null;
    state.motionType = who ? type : null;
    return;
  }
  const rng = state.rng;
  // Whether the call has motion at all: the book's motion rate, or about half.
  const rate = state.book && state.book.motionRate != null ? state.book.motionRate : 0.5;
  const te = state.offense.find((p) => p.pos === "TE" && (p.role === "f2" || p.role === "f3" || p.role === "b2"));
  const gun = (state.formDef || FORMATIONS[state.formation]).qb === "gun";
  const options = [];
  // Jet motion drags a defender to a screen; a screen only gets it when the
  // call names it.
  const activePlay = state.playDef || CONCEPTS[state.concept];
  const screen = activePlay && activePlay.family === "screen";
  if (state.motionMan) {
    options.push(["across", 3], ["return", 2]);
    if (!screen) options.push(["jet", 3]);
    if (gun) options.push(["orbit", 1.5]);
  }
  if (te) options.push(["shift", state.motionMan ? 1.5 : 4]);
  // The call names its motion ("Jet Sweep RB Screen"): he always goes.
  if (state.book && state.book.motion && state.motionMan) {
    state.motionType = state.book.motion;
    return;
  }
  if (!options.length || !rng.chance(rate)) {
    state.motionMan = null;
    state.motionType = null;
    return;
  }
  state.motionType = rng.weighted(options);
  if (state.motionType === "shift") state.motionMan = te.id;
}

// Where called motion takes him (also drawn with his route at the line).
export function motionPath(state, p, type) {
  const side = p.x < state.ballX ? -1 : 1;
  const los = state.los;
  const qb = state.formDef?.qb ?? FORMATIONS[state.formation]?.qb;
  const clear = los - (qb === "center" ? 2.15 : 2.35);
  const edge = 2 * LINE_SPLIT + 1.3;
  const boxOut = 2 * LINE_SPLIT + 0.8;
  const startX =
    Math.abs(p.x - state.ballX) > edge
      ? state.ballX + side * edge
      : Math.abs(p.x - state.ballX) > boxOut
      ? state.ballX + side * boxOut
      : p.x - side * 0.25;
  switch (type) {
    case "return": {
      const turnX = Math.abs(p.x - state.ballX) > edge + 1.2 ? state.ballX + side * (edge + 0.6) : state.ballX + side * edge;
      return [{ x: turnX, y: Math.min(p.y, clear) }, { x: p.x, y: p.y }];
    }
    case "orbit":
      return [
        { x: startX, y: los - 5.6 },
        { x: state.ballX + side * 2.2, y: los - 7.4 },
        { x: state.ballX - side * 2.2, y: los - 7.4 },
        { x: state.ballX - side * edge, y: los - 5.2 },
        { x: state.ballX - side * 6.2, y: los - 1.4 },
      ];
    case "shift": {
      const spots = [
        { x: state.ballX - side * INLINE_TE, y: los - 0.7 },
        { x: state.ballX - side * (INLINE_TE + 1.35), y: los - 1.4 },
        { x: state.ballX - side * (INLINE_TE + 2.7), y: los - 1.4 },
      ];
      const dest = spots.find((pt) => !state.offense.some((o) => o.id !== p.id && hypot(o.x - pt.x, o.y - pt.y) < 1.2)) || spots[spots.length - 1];
      const exitX = Math.abs(dest.x - state.ballX) > boxOut + 0.5 ? dest.x + side * 0.8 : state.ballX - side * boxOut;
      return [{ x: startX, y: clear }, { x: exitX, y: clear }, dest];
    }
    case "jet":
      return [{ x: startX, y: clear }, { x: state.ballX - side * edge, y: clear }, { x: state.ballX - side * 11, y: clear }];
    default:
      return [{ x: startX, y: clear }, { x: state.ballX - side * edge, y: clear }, { x: state.ballX - side * 6.2, y: los - 1.5 }];
  }
}

function planFollowerLane(state, f, m, customObs = null, goalSpot = null) {
  const gap = MIN_DEFENDER_GAP + 0.04;
  const floorY = state.los + 0.55;
  const underFloor = state.los + 2.36;
  const baseY = m.type === "orbit" ? Math.max(f.y, state.los + 1.5) : f.y;
  const wantBase = goalSpot ? Math.max(goalSpot.y, floorY) : Math.max(baseY, floorY);
  const endWp = m.type === "return" ? m.path[0] : m.path[m.path.length - 1];
  const endX = goalSpot
    ? clamp(goalSpot.x, 1.3, FIELD_WIDTH - 1.3)
    : m.type === "return"
    ? clamp(endWp.x, 1.3, FIELD_WIDTH - 1.3)
    : clamp(endWp.x + (endWp.x < state.ballX ? 0.8 : -0.8), 1.3, FIELD_WIDTH - 1.3);
  const endY = goalSpot ? Math.max(goalSpot.y, floorY) : wantBase;
  const obs = customObs
    ? customObs.filter((eo) => eo.id !== f.id)
    : state.defense.filter((d) => d.id !== f.id);
  const stepX = 0.25;
  const pad = m.type === "return" ? 0.45 : 1.5;
  let spanMinX = Math.min(f.x, endX);
  let spanMaxX = Math.max(f.x, endX);
  if (!goalSpot || m.type !== "return") {
    for (const w of m.path) {
      const wx = clamp(w.x + (w.x < state.ballX ? 0.8 : -0.8), 1.3, FIELD_WIDTH - 1.3);
      if (wx < spanMinX) spanMinX = wx;
      if (wx > spanMaxX) spanMaxX = wx;
    }
  }
  const minX = Math.max(1.25, spanMinX - pad);
  const maxX = Math.min(FIELD_WIDTH - 1.25, spanMaxX + pad);
  const n = Math.max(2, Math.ceil((maxX - minX) / stepX) + 1);
  const maxY = Math.max(wantBase + 5.5, endY + 5.5, state.los + 10.5);
  const stepY = 0.125;
  const rawY = [];
  for (let y = floorY; y <= maxY + 1e-6; y += stepY) rawY.push(y);
  rawY.push(wantBase, endY, Math.max(f.y, floorY));
  rawY.sort((a, b) => a - b);
  const yGrid = [];
  for (const y of rawY) if (!yGrid.length || y - yGrid[yGrid.length - 1] > 0.02) yGrid.push(y);
  const mLen = yGrid.length;
  const isFree = (x, y) => {
    for (const o of obs) {
      const dx = x - o.x;
      if (Math.abs(dx) >= gap) continue;
      if (hypot(dx, y - o.y) < gap) return false;
      // Never cut underneath the D-line/EDGE front wall inside the box, or
      // dip below the D-line clearance alley when detouring under linebackers.
      if ((o.pos === "DL" || o.pos === "EDGE") && y < o.y && y < underFloor) return false;
    }
    if (y < wantBase - 0.05 && y < underFloor) return false;
    return true;
  };
  const startI = clamp(Math.round((f.x - minX) / stepX), 0, n - 1);
  const free = Array.from({ length: n }, (_, i) => {
    const x = minX + i * stepX;
    const arr = new Uint8Array(mLen);
    for (let j = 0; j < mLen; j++) if (isFree(x, yGrid[j])) arr[j] = 1;
    return arr;
  });
  const solveDir = (order, maxDyLimit, startJFixed = -1) => {
    if (order.length < 2) return null;
    const dp = Array.from({ length: order.length }, () => new Float64Array(mLen).fill(1e9));
    const prev = Array.from({ length: order.length }, () => new Int16Array(mLen).fill(-1));
    const firstI = order[0];
    for (let j = 0; j < mLen; j++) {
      if (!free[firstI][j]) continue;
      if (startJFixed >= 0 && j !== startJFixed) continue;
      dp[0][j] = Math.abs(yGrid[j] - f.y) * 12;
    }
    const maxStepJ = Math.ceil(maxDyLimit / stepY) + 1;
    for (let k = 1; k < order.length; k++) {
      const i = order[k];
      const pi = order[k - 1];
      const x = minX + i * stepX;
      const midX = (x + (minX + pi * stepX)) * 0.5;
      // Allow a slightly steeper initial sidestep only during the first ~1.5 yd
      // when a defender starts directly alongside a teammate (e.g. dime NB/FS).
      const lim = k <= 6 ? Math.max(maxDyLimit, 0.30) : maxDyLimit;
      const stepLim = k <= 6 ? Math.max(maxStepJ, 3) : maxStepJ;
      for (let j = 0; j < mLen; j++) {
        if (!free[i][j]) continue;
        const y = yGrid[j];
        const over = y - wantBase;
        const nearEnd = Math.abs(x - endX) <= stepX * 2.5 ? Math.abs(y - endY) * 6.0 : 0;
        const dev = (m.type === "jet"
          ? (over >= 0 ? over * 1.4 + over * over * 1.8 : -over * 1.0)
          : (over >= 0 ? over * 1.3 + over * over * 1.2 : (-over) * 2.8 + over * over * 3.5)) + nearEnd;
        let best = 1e9;
        let bestPj = -1;
        const loJ = Math.max(0, j - stepLim);
        const hiJ = Math.min(mLen - 1, j + stepLim);
        for (let pj = loJ; pj <= hiJ; pj++) {
          const base = dp[k - 1][pj];
          if (base >= 1e8) continue;
          const dy = y - yGrid[pj];
          if (Math.abs(dy) > lim + 1e-6) continue;
          if (!isFree(midX, (y + yGrid[pj]) * 0.5)) continue;
          const cost = base + dev + Math.abs(dy) * 0.25 + dy * dy * 0.8;
          if (cost < best) {
            best = cost;
            bestPj = pj;
          }
        }
        dp[k][j] = best;
        prev[k][j] = bestPj;
      }
    }
    const lastK = order.length - 1;
    let bestJ = -1;
    let bestCost = 1e9;
    for (let j = 0; j < mLen; j++) {
      const c = dp[lastK][j] + Math.abs(yGrid[j] - endY) * 2;
      if (c < bestCost) {
        bestCost = c;
        bestJ = j;
      }
    }
    if (bestJ < 0 || bestCost >= 1e8) return null;
    const out = new Int16Array(order.length);
    let curJ = bestJ;
    for (let k = lastK; k >= 0; k--) {
      out[k] = curJ;
      curJ = prev[k][curJ];
      if (curJ < 0) break;
    }
    return out;
  };
  const dirIdx = f.x <= endX ? 1 : -1;
  const mainOrder = [];
  for (let i = startI; dirIdx > 0 ? i <= n - 1 : i >= 0; i += dirIdx) mainOrder.push(i);
  const backOrder = [];
  for (let i = startI; dirIdx > 0 ? i >= 0 : i <= n - 1; i -= dirIdx) backOrder.push(i);
  const solve = (maxDyLimit) => {
    const mainJ = solveDir(mainOrder, maxDyLimit, -1);
    if (!mainJ) return null;
    const lane = new Float64Array(n).fill(wantBase);
    for (let k = 0; k < mainOrder.length; k++) lane[mainOrder[k]] = yGrid[mainJ[k]];
    if (backOrder.length >= 2) {
      const backJ =
        solveDir(backOrder, maxDyLimit, mainJ[0]) ||
        solveDir(backOrder, 0.45, mainJ[0]) ||
        solveDir(backOrder, 0.9, mainJ[0]) ||
        solveDir(backOrder, 1.5, mainJ[0]) ||
        solveDir(backOrder, 1.5, -1);
      if (backJ) {
        for (let k = 1; k < backOrder.length; k++) lane[backOrder[k]] = yGrid[backJ[k]];
      } else {
        const firstY = lane[startI];
        for (let k = 1; k < backOrder.length; k++) {
          const i = backOrder[k];
          const prevY = lane[backOrder[k - 1]];
          const x = minX + i * stepX;
          if (isFree(x, prevY)) {
            lane[i] = prevY;
          } else {
            let bestY = firstY;
            let bestD = Infinity;
            for (let j = 0; j < mLen; j++) {
              if (!free[i][j]) continue;
              const d = Math.abs(yGrid[j] - prevY);
              if (d < bestD) {
                bestD = d;
                bestY = yGrid[j];
              }
            }
            lane[i] = bestY;
          }
        }
      }
    }
    return lane;
  };
  const lane = solve(0.24) || solve(0.36) || solve(0.52);
  if (!lane) return null;
  // Smooth the piecewise-linear grid contour with collision-checked 3-point
  // passes so the follower banks through continuous curvature (<10 deg/tick).
  for (let pass = 0; pass < 4; pass++) {
    for (let i = 1; i < n - 1; i++) {
      const sm = 0.25 * lane[i - 1] + 0.5 * lane[i] + 0.25 * lane[i + 1];
      const x = minX + i * stepX;
      if (isFree(x, sm) && isFree(x - stepX * 0.5, (lane[i - 1] + sm) * 0.5) && isFree(x + stepX * 0.5, (sm + lane[i + 1]) * 0.5)) {
        lane[i] = sm;
      }
    }
  }
  return { minX, stepX, n, lane, wantBase };
}

function sampleFollowerLane(plan, x) {
  const pos = clamp((x - plan.minX) / plan.stepX, 0, plan.n - 1);
  const i0 = Math.floor(pos);
  const i1 = Math.min(plan.n - 1, i0 + 1);
  const t = pos - i0;
  return plan.lane[i0] * (1 - t) + plan.lane[i1] * t;
}

function startMotion(state) {
  const p = state.byId[state.motionMan];
  const type = state.motionType || "across";
  const path = motionPath(state, p, type);
  state.motion = { id: p.id, type, path, idx: 0, from: { x: p.x, y: p.y }, dir: p.x < state.ballX ? 1 : -1, t0: state.t, done: false };
  p.status = "motion";
  if (onNewClock(state.dropKey, state.playDef || CONCEPTS[state.concept])) planClear(state, p, state.motion);
  // Lock: the man defender travels with him. Bump: they pass him off by the
  // numbers, which makes man look like zone. A shift resets everybody.
  const follower = type === "shift" ? null : state.defense.find((d) => d.ai.assign.t === "man" && d.ai.assign.targetId === p.id);
  const bump = follower && state.rng.chance(state.knobs.banjo);
  state.motion.followerId = follower && !bump ? follower.id : null;
  state.motion.bump = !!bump;
  state.motion.read = follower && !bump ? "man" : "zone";
  if (state.motion.followerId) {
    state.motion.followY = type === "orbit" ? Math.max(follower.y, state.los + 1.5) : follower.y;
    state.motion.lanePlan = planFollowerLane(state, follower, state.motion);
  }
}

function motionFollowSpot(state, f, tx, baseY, prevY = baseY, lanePlan = null) {
  const x = clamp(tx, 1.3, FIELD_WIDTH - 1.3);
  const floorY = state.los + 0.55;
  const wantBase = Math.max(baseY, floorY);
  if (lanePlan) {
    // Follow the pre-planned smooth crossing contour at a short lookahead
    // along travel direction so the DB banks into each obstacle smoothly
    // without early climbing or dead-end pockets.
    const travel = x - f.x;
    const stepAhead = Math.abs(travel) > 0.25 ? Math.sign(travel) * Math.min(Math.abs(travel), 0.75) : travel;
    const lookX = clamp(f.x + stepAhead, 1.3, FIELD_WIDTH - 1.3);
    const yNow = sampleFollowerLane(lanePlan, f.x);
    const yNext = sampleFollowerLane(lanePlan, lookX);
    let y = Math.abs(yNext - wantBase) >= Math.abs(yNow - wantBase) ? yNext : (yNow + yNext) * 0.5;
    // Safety fallback in case a disguised defender shifted slightly after motion start
    const nearObs = state.defense.filter((d) => d.id !== f.id && Math.abs(d.x - lookX) < 1.28);
    if (nearObs.some((d) => hypot(lookX - d.x, y - d.y) < 1.26)) {
      const underFloor = state.los + 2.36;
      const cands = [];
      for (const d of nearObs) {
        const dx = lookX - d.x;
        const need = Math.sqrt(Math.max(0, 1.28 * 1.28 - dx * dx));
        if (d.pos !== "DL" && d.pos !== "EDGE" && d.y - need >= underFloor) cands.push(d.y - need);
        cands.push(d.y + need);
      }
      const clear = cands.filter((cy) => cy >= floorY && !nearObs.some((d) => hypot(lookX - d.x, cy - d.y) < 1.26));
      if (clear.length) {
        clear.sort((a, b) => Math.abs(a - y) - Math.abs(b - y));
        y = clear[0];
      }
    }
    return { x, y };
  }
  const travel = x - f.x;
  const offMan = wantBase >= state.los + 3.0;
  const horizon = offMan ? 4.8 : 2.6;
  const dir = Math.sign(travel);
  let lookX = dir && Math.abs(travel) < horizon ? f.x + dir * horizon : x;
  if (Math.abs(travel) > horizon) lookX = f.x + dir * horizon;
  if (Math.abs(travel) < 0.8) lookX = x;
  const loX = Math.min(f.x, lookX);
  const hiX = Math.max(f.x, lookX);
  const rxOf = (d) => (d.x < loX ? loX - d.x : d.x > hiX ? d.x - hiX : 0);
  const avoid = state.defense.filter((d) => d.id !== f.id && rxOf(d) < 1.29);
  const blocked = (cy) => avoid.some((d) => hypot(rxOf(d), cy - d.y) < 1.26);
  let y = wantBase;
  if (blocked(y)) {
    const cands = [];
    const underFloor = state.los + 2.36;
    for (const d of avoid) {
      const rx = rxOf(d);
      const need = Math.sqrt(Math.max(0, 1.28 * 1.28 - rx * rx));
      if (d.pos !== "DL" && d.pos !== "EDGE" && d.y - need >= underFloor) cands.push(d.y - need);
      cands.push(d.y + need);
    }
    const clear = cands.filter((cy) => cy >= floorY && !blocked(cy));
    if (clear.length) {
      const score = (cy) => Math.abs(cy - wantBase) + (cy > wantBase ? 0.15 : 0) + Math.abs(cy - prevY) * 0.15;
      clear.sort((a, b) => score(a) - score(b));
      y = clear[0];
    } else if (cands.length) {
      y = Math.max(y, ...cands);
    }
  }
  return { x, y };
}

function projectSingleClear(state, mover, gap, travelDir = 0, prevPos = null, maxStep = Infinity) {
  const isClear = (cx, cy, skipId) => !state.defense.some((o) => o.id !== mover.id && o.id !== skipId && hypot(cx - o.x, cy - o.y) < gap - 1e-3);
  const floorY = state.los + 0.55;
  for (let pass = 0; pass < 16; pass++) {
    let pushed = false;
    for (const o of state.defense) {
      if (o.id === mover.id) continue;
      const dx = mover.x - o.x;
      const dy = mover.y - o.y;
      const dist = hypot(dx, dy);
      if (dist >= gap - 1e-3) continue;
      if (travelDir && gap - dist > 0.12) {
        const needY = Math.sqrt(Math.max(0, gap * gap - dx * dx)) + 0.003;
        const over = o.y + needY;
        const under = o.y - needY;
        const canUnder = o.pos !== "DL" && o.pos !== "EDGE" && under >= floorY;
        const opts = [];
        if (canUnder) opts.push(under);
        opts.push(over);
        const clean = opts.filter((cy) => isClear(mover.x, cy, o.id));
        if (clean.length) {
          clean.sort((a, b) => Math.abs(a - mover.y) - Math.abs(b - mover.y));
          mover.y = clean[0];
          pushed = true;
          continue;
        }
        const fwdX = clamp(mover.x + travelDir * Math.min(0.18, gap - dist + 0.02), 1.25, FIELD_WIDTH - 1.25);
        const fwdNeedY = Math.sqrt(Math.max(0, gap * gap - (fwdX - o.x) * (fwdX - o.x))) + 0.003;
        const fOver = o.y + fwdNeedY;
        const fUnder = o.y - fwdNeedY;
        mover.x = fwdX;
        mover.y = canUnder && isClear(fwdX, fUnder, o.id) ? fUnder : Math.max(floorY, fOver);
        pushed = true;
        continue;
      }
      const ux = dist > 1e-4 ? dx / dist : 0;
      const uy = dist > 1e-4 ? dy / dist : 1;
      const need = gap - dist + 0.002;
      mover.x = clamp(mover.x + ux * need, 1.25, FIELD_WIDTH - 1.25);
      mover.y = Math.max(state.los + 0.5, mover.y + uy * need);
      pushed = true;
    }
    if (!pushed) break;
  }
  if (prevPos && Number.isFinite(maxStep)) {
    const dx = mover.x - prevPos.x;
    const dy = mover.y - prevPos.y;
    const moved = hypot(dx, dy);
    const needFix = moved > maxStep + 1e-4 || !isClear(mover.x, mover.y, null);
    if (needFix && isClear(prevPos.x, prevPos.y, null)) {
      // Try radial cap first; if that clips a teammate, slide smoothly along
      // the clear tangent around the closest blocker at up to maxStep so the
      // follower neither pops past maxStep nor stalls against a teammate.
      const capX = moved > 1e-4 ? clamp(prevPos.x + (dx / moved) * Math.min(moved, maxStep), 1.25, FIELD_WIDTH - 1.25) : prevPos.x;
      const capY = moved > 1e-4 ? Math.max(floorY, prevPos.y + (dy / moved) * Math.min(moved, maxStep)) : prevPos.y;
      if (isClear(capX, capY, null)) {
        mover.x = capX;
        mover.y = capY;
      } else {
        const wantX = travelDir || (moved > 1e-4 ? dx / moved : 0);
        const wantY = moved > 1e-4 ? dy / moved : 0;
        const underFloor = state.los + 2.36;
        const keepHigh = prevPos.y >= state.los + 1.8 && Math.abs(prevPos.x - state.ballX) < 6.0;
        let bestPt = null;
        let bestScore = -Infinity;
        // Sample clear directions around the maxStep ring (favoring forward
        // travel and upfield escape; never duck into the D-line pocket below
        // underFloor when already at linebacker depth).
        for (const frac of [1.0, 0.75, 0.5]) {
          const r = maxStep * frac;
          for (let a = 0; a < 16; a++) {
            const ang = (a / 16) * Math.PI * 2;
            const cx = clamp(prevPos.x + cos(ang) * r, 1.25, FIELD_WIDTH - 1.25);
            const cy = Math.max(floorY, prevPos.y + sin(ang) * r);
            if (!isClear(cx, cy, null)) continue;
            const sx = cx - prevPos.x;
            const sy = cy - prevPos.y;
            const pocketPen = keepHigh && cy < underFloor && sy < 0 ? -4.0 : 0;
            const score = sx * wantX * 2.0 + sy * wantY + sy * 0.65 + hypot(sx, sy) * 0.25 + pocketPen;
            if (score > bestScore) {
              bestScore = score;
              bestPt = { x: cx, y: cy };
            }
          }
          if (bestPt) break;
        }
        if (bestPt) {
          mover.x = bestPt.x;
          mover.y = bestPt.y;
        } else {
          mover.x = prevPos.x;
          mover.y = prevPos.y;
        }
      }
    }
  }
}

const MOTION_SETTLE_STEP = 0.15;
const REALIGN_CLEAR = 1.65;
const REALIGN_PATH_HIT = 1.55;

function forEachPerm(n, fn) {
  const arr = Array.from({ length: n }, (_, i) => i);
  const c = new Int8Array(n);
  fn(arr);
  let i = 0;
  while (i < n) {
    if (c[i] < i) {
      const k = i % 2 === 0 ? 0 : c[i];
      const tmp = arr[k];
      arr[k] = arr[i];
      arr[i] = tmp;
      fn(arr);
      c[i] += 1;
      i = 0;
    } else {
      c[i] = 0;
      i += 1;
    }
  }
}

function isDeepSafetyJob(state, job) {
  if (job.show.y - state.los >= 11.0 || job.truePre.y - state.los >= 11.0) return true;
  if (job.assign.t === "zone" && /^(deepMiddle|thirdM|half[LR]|quarter)/.test(job.assign.zone)) return true;
  return false;
}

function matchJobGroup(state, group, prevPos) {
  if (group.length < 2) return;
  const tell = state.tell || 0;
  const ballX = state.ballX;
  const los = state.los;
  const zoneRead = !!(state.motion && state.motion.read === "zone" && state.motion.type !== "shift");
  const jobs = group.map((d) => ({
    assign: d.ai.assign,
    show: { x: d.show.x, y: d.show.y },
    truePre: { x: d.truePre.x, y: d.truePre.y },
    goal: tellSpot(state, d, tell),
    deep: false,
    wideWrMan: false,
    boxRush: false,
  }));
  for (const job of jobs) {
    job.deep = isDeepSafetyJob(state, job);
    if (job.assign.t === "man" && job.assign.targetId) {
      const tgt = state.byId[job.assign.targetId];
      job.wideWrMan = !!(tgt && tgt.pos === "WR" && Math.abs(tgt.x - ballX) > 5.0);
    }
    job.boxRush = job.assign.t === "rush" && (job.assign.gap === "A" || job.assign.gap === "B");
  }
  const prev = group.map((d) => prevPos.get(d.id) || { x: d.x, y: d.y });
  const isSafety = group.map((d) => d.role === "FS" || d.role === "SS");
  let best = Array.from({ length: group.length }, (_, i) => i);
  let bestCost = Infinity;
  forEachPerm(group.length, (perm) => {
    let cost = 0;
    let same = true;
    for (let i = 0; i < group.length; i++) {
      const k = perm[i];
      if (k !== i) same = false;
      const d = group[i];
      const job = jobs[k];
      // Deep safety zones stay with safeties (FS / SS) so linebackers and
      // slot corners never inherit deep-post or quarters shell jobs.
      if (job.deep && !isSafety[i]) return;
      const p = prev[i];
      const g = job.goal;
      cost += hypot(p.x - g.x, p.y - g.y);
      if (job.wideWrMan && d.pos === "LB") cost += 8.0;
      if (job.boxRush && d.pos === "CB") cost += 6.0;
      if (job.boxRush && isSafety[i] && p.y - los > 9.5) cost += 2.0;
      if (zoneRead) {
        const pSide = p.x - ballX;
        const gSide = g.x - ballX;
        const crossesBall = pSide * gSide < -0.25 && Math.abs(pSide) >= 0.4 && Math.abs(gSide) >= 0.4;
        if (crossesBall) {
          const startUnder = p.y - los <= 9.5;
          const endUnder = g.y - los <= 9.5;
          if (startUnder && endUnder) {
            // An interior A-gap bump over the center is minor compared to an
            // underneath defender visibly chasing across the ball.
            const aGapBump = Math.abs(pSide) <= 1.2 && Math.abs(gSide) <= 1.2;
            cost += aGapBump ? 6.0 : 80.0 + Math.abs(g.x - p.x) * 2.0;
          } else if (startUnder && !endUnder) {
            // Cover 3 safety spin up to the post (bailing away from LOS).
            cost += 2.0;
          }
        }
      }
    }
    for (let i = 0; i < group.length; i++) {
      for (let j = i + 1; j < group.length; j++) {
        const gi = jobs[perm[i]].goal;
        const gj = jobs[perm[j]].goal;
        if (Math.abs((prev[i].y + gi.y) / 2 - (prev[j].y + gj.y) / 2) < 3.0 && (prev[j].x - prev[i].x) * (gj.x - gi.x) < -0.25) {
          cost += 2.0;
        }
      }
    }
    if (!same) cost += 0.001;
    if (cost < bestCost - 1e-4) {
      bestCost = cost;
      best = perm.slice();
    }
  });
  if (best.every((k, i) => k === i)) return;
  let realignedMan = false;
  const trueShell = COVERAGES[state.coverageKey].shell;
  for (let i = 0; i < group.length; i++) {
    const d = group[i];
    const job = jobs[best[i]];
    d.ai.assign = job.assign;
    if (best[i] !== i && state.coverageKey === "cover0" && d.role === "SS" && job.assign.t === "man") {
      d.show = alignFront(d.role, d.pos, state.shownShell, d.ai.assign, state.numbering, state.ballX, state.los, state.press);
      d.truePre = alignFront(d.role, d.pos, trueShell, d.ai.assign, state.numbering, state.ballX, state.los, state.press);
      realignedMan = true;
    } else {
      d.show = job.show;
      d.truePre = job.truePre;
    }
  }
  if (realignedMan) {
    const showItems = state.defense.map((d) => ({ id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: d.show.x, y: d.show.y }));
    const trueItems = state.defense.map((d) => ({ id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: d.truePre.x, y: d.truePre.y }));
    separateDefenders(showItems, { ballX: state.ballX, los: state.los });
    separateDefenders(trueItems, { ballX: state.ballX, los: state.los });
    for (let i = 0; i < state.defense.length; i++) {
      state.defense[i].show = { x: showItems[i].x, y: showItems[i].y };
      state.defense[i].truePre = { x: trueItems[i].x, y: trueItems[i].y };
    }
    if (state.disguised) separateTellPaths(state.defense, { ballX: state.ballX, los: state.los, fake: !!COVERAGES[state.coverageKey].fake });
  }
}

function tradeRealignJobs(state, prevPos, lockedIds = null) {
  const unlocked = (d) => !lockedIds || !lockedIds.has(d.id);
  const secondThird = state.defense.filter(
    (d) => d.pos !== "DL" && d.pos !== "EDGE" && d.role !== "LCB" && d.role !== "RCB" && unlocked(d),
  );
  if (secondThird.length >= 2) matchJobGroup(state, secondThird, prevPos);
}

function segmentsCross(a0, a1, b0, b1) {
  const ccw = (p, q, r) => (r.y - p.y) * (q.x - p.x) > (q.y - p.y) * (r.x - p.x);
  return ccw(a0, b0, b1) !== ccw(a1, b0, b1) && ccw(a0, a1, b0) !== ccw(a0, a1, b1);
}

function computeRealignGoals(state, tell, fixedIds = null) {
  const items = state.defense.map((d) => {
    const locked = fixedIds && fixedIds.has(d.id);
    const at = locked ? { x: d.x, y: d.y } : tellSpot(state, d, tell);
    return { id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: at.x, y: at.y };
  });
  let overlap = false;
  for (let i = 0; i < items.length && !overlap; i++) {
    for (let j = i + 1; j < items.length; j++) {
      if (hypot(items[j].x - items[i].x, items[j].y - items[i].y) < MIN_DEFENDER_GAP - 1e-4) {
        overlap = true;
        break;
      }
    }
  }
  if (overlap) {
    if (fixedIds && fixedIds.size) separateDefenders(items, { ballX: state.ballX, los: state.los, fixedIds });
    separateDefenders(items, { ballX: state.ballX, los: state.los });
  }
  const goals = new Map();
  for (const it of items) goals.set(it.id, { x: it.x, y: it.y });
  return goals;
}

function pickClearLaneY(state, it, info, usedLanes, tell, clearPad = 0.16, avoidY = null) {
  const loX = Math.min(it.start.x, it.goal.x) - 1.45;
  const hiX = Math.max(it.start.x, it.goal.x) + 1.45;
  const baseY = Math.max(it.start.y, it.goal.y, state.los + 0.8);
  const floorY = state.los + 0.8;
  const m = state.motion;
  const fPlan = m && !m.done && m.lanePlan ? m.lanePlan : null;
  const check = (laneClear, yCap, ignoreMovedStarts = false, checkVert = true) => {
    const isLaneClear = (laneY) => {
      if (laneY < floorY || laneY > yCap) return false;
      if (avoidY !== null && Math.abs(laneY - avoidY) < 0.8) return false;
      const p1 = { x: it.start.x, y: laneY };
      const p2 = { x: it.goal.x, y: laneY };
      for (const o of info) {
        if (o.id === it.id) continue;
        const oMoved = hypot(o.goal.x - o.start.x, o.goal.y - o.start.y) > 1.0;
        const pts = ignoreMovedStarts && oMoved ? [o.goal] : [o.start, o.goal];
        if (!ignoreMovedStarts && state.disguised && laneClear >= MIN_DEFENDER_GAP + 0.12) pts.push(tellSpot(state, o.d, Math.min(1, tell + 0.3)));
        const flatMover = !ignoreMovedStarts && Math.abs(o.goal.y - o.start.y) <= 2.2;
        if (flatMover) {
          const oLoX = Math.min(...pts.map((q) => q.x));
          const oHiX = Math.max(...pts.map((q) => q.x));
          if (oHiX >= loX && oLoX <= hiX) {
            const oMinY = Math.min(...pts.map((q) => q.y));
            const oMaxY = Math.max(...pts.map((q) => q.y));
            if (laneY >= oMinY - laneClear && laneY <= oMaxY + laneClear) return false;
          }
        } else {
          for (const q of pts) {
            if (q.x >= loX && q.x <= hiX && Math.abs(laneY - q.y) < laneClear) return false;
          }
        }
        if ((o.d.pos === "DL" || o.d.pos === "EDGE") && o.start.x >= loX && o.start.x <= hiX && laneY < o.start.y + laneClear) return false;
        if (checkVert) {
          const dropClear = MIN_DEFENDER_GAP - 0.02;
          if (Math.abs(laneY - it.goal.y) > 0.25 && pointSegment(o.goal, p2, it.goal).d < dropClear) return false;
          if (!oMoved && Math.abs(laneY - it.start.y) > 0.25 && pointSegment(o.start, it.start, p1).d < dropClear) return false;
        }
      }
      const myDir = state.motion?.type !== "shift" && Math.abs(it.goal.x - it.start.x) > 0.6 ? Math.sign(it.goal.x - it.start.x) : 0;
      const fNow = fPlan ? state.byId[m.followerId] : null;
      for (const used of usedLanes) {
        if (used.hiX < loX || used.loX > hiX) continue;
        const fDelaysFront = !!(fNow && Math.abs(fNow.x - used.startX) < 3.5 && Math.abs(fNow.y - it.start.y) < 1.8);
        if (!fDelaysFront && myDir && used.dir === myDir && Math.abs(used.startX - it.start.x) >= 2.2 && Math.abs(used.goalX - it.goal.x) >= 2.2) continue;
        if (Math.abs(laneY - used.laneY) < laneClear) return false;
      }
      if (fPlan) {
        const f = state.byId[m.followerId];
        const fNear = !f || (f.x >= loX - 6.0 && f.x <= hiX + 6.0);
        if (fNear) {
          for (let x = Math.max(loX, fPlan.minX); x <= Math.min(hiX, fPlan.minX + (fPlan.n - 1) * fPlan.stepX); x += 0.5) {
            if (Math.abs(laneY - sampleFollowerLane(fPlan, x)) < laneClear) return false;
          }
        }
      }
      return true;
    };
    let bestY = null;
    let bestLen = Infinity;
    const consider = (y) => {
      if (!isLaneClear(y)) return;
      const len = Math.abs(y - it.start.y) + Math.abs(it.goal.x - it.start.x) + Math.abs(it.goal.y - y) + (y < baseY ? 0.35 : 0);
      if (len < bestLen) {
        bestLen = len;
        bestY = y;
      }
    };
    consider(baseY);
    for (let off = 0.2; off <= 14.0; off += 0.2) {
      consider(baseY + off);
      if (baseY - off >= state.los + 2.45) consider(baseY - off);
    }
    return bestY;
  };
  const shortCap = Math.max(baseY + 4.4, state.los + 7.5);
  const nearCap = Math.max(baseY + 5.8, state.los + 10.2);
  return (
    check(MIN_DEFENDER_GAP + clearPad, shortCap, false, true) ??
    check(MIN_DEFENDER_GAP + 0.05, shortCap, true, true) ??
    check(MIN_DEFENDER_GAP + clearPad, nearCap, false, true) ??
    check(MIN_DEFENDER_GAP + 0.05, nearCap, true, true) ??
    check(MIN_DEFENDER_GAP + clearPad, shortCap, false, false) ??
    check(MIN_DEFENDER_GAP + 0.05, nearCap, true, false) ??
    check(MIN_DEFENDER_GAP + clearPad, state.los + 19.2, false, true) ??
    check(MIN_DEFENDER_GAP + 0.04, state.los + 19.2, true, false) ??
    baseY + 1.8
  );
}

function planClearDetour(state, it, info, usedLanes, tell) {
  const obs = [];
  for (const o of info) {
    if (o.id === it.id) continue;
    obs.push(o.goal);
    const oMove = hypot(o.goal.x - o.start.x, o.goal.y - o.start.y);
    if (oMove <= 1.0 && oMove > 0.05) obs.push({ x: o.start.x, y: o.start.y, startOnly: oMove > 0.25 });
  }
  const m = state.motion;
  const fPlan = m && !m.done && m.lanePlan ? m.lanePlan : null;
  const fObj = fPlan && m.followerId ? state.byId[m.followerId] : null;
  const segClear = (a, b, toGoal = false, fromStart = false) => {
    for (const q of obs) {
      if (q.startOnly && !fromStart) continue;
      const ps = pointSegment(q, a, b);
      if (ps.d < MIN_DEFENDER_GAP - 0.02) {
        if (toGoal && ps.t > 0.90 && hypot(q.x - it.goal.x, q.y - it.goal.y) >= MIN_DEFENDER_GAP - 0.05) continue;
        if (fromStart && ps.t < 0.12 && hypot(q.x - it.start.x, q.y - it.start.y) < MIN_DEFENDER_GAP - 0.02 && hypot(q.x - b.x, q.y - b.y) > hypot(q.x - a.x, q.y - a.y)) continue;
        return false;
      }
    }
    const segDx = Math.abs(b.x - a.x);
    const segDy = Math.abs(b.y - a.y);
    if (fPlan && segDx > 1.2 && segDx > segDy && (!fObj || (fObj.x >= Math.min(a.x, b.x) - 6.0 && fObj.x <= Math.max(a.x, b.x) + 6.0))) {
      const fEnd = fPlan.minX + (fPlan.n - 1) * fPlan.stepX;
      for (let u = 0.1; u <= 0.95; u += 0.15) {
        const px = lerp(a.x, b.x, u);
        if (px < fPlan.minX || px > fEnd) continue;
        const py = lerp(a.y, b.y, u);
        if (Math.abs(py - sampleFollowerLane(fPlan, px)) < MIN_DEFENDER_GAP + 0.06) return false;
      }
    }
    return true;
  };
  const pathClear = (wps) => {
    let prev = it.start;
    for (let wi = 0; wi < wps.length; wi++) {
      const w = wps[wi];
      if (!segClear(prev, w, false, wi === 0)) return false;
      prev = w;
    }
    return segClear(prev, it.goal, true, wps.length === 0);
  };
  const pathLen = (wps) => {
    let prev = it.start;
    let len = 0;
    for (const w of wps) {
      len += hypot(w.x - prev.x, w.y - prev.y);
      prev = w;
    }
    return len + hypot(it.goal.x - prev.x, it.goal.y - prev.y);
  };

  if (segClear(it.start, it.goal, true, true)) {
    return { wps: [], len: hypot(it.goal.x - it.start.x, it.goal.y - it.start.y), laneY: null };
  }

  let best = null;
  const offer = (wps, laneY = null) => {
    const clean = [];
    let prev = it.start;
    for (const w of wps) {
      if (hypot(w.x - prev.x, w.y - prev.y) > 0.12 && hypot(w.x - it.goal.x, w.y - it.goal.y) > 0.12) {
        clean.push({ x: clamp(w.x, 1.4, FIELD_WIDTH - 1.4), y: clamp(w.y, state.los + 1.0, state.los + 19.2) });
        prev = clean[clean.length - 1];
      }
    }
    if (!pathClear(clean)) return;
    const len = pathLen(clean);
    if (!best || len < best.len) best = { wps: clean, len, laneY };
  };

  const dx = Math.abs(it.goal.x - it.start.x);
  const dy = Math.abs(it.goal.y - it.start.y);
  let fallbackLaneY = null;
  if (dx > 0.6 || dy < 1.0) {
    const pad = state.motion && state.motion.done ? 0.14 : 0.32;
    const laneY = pickClearLaneY(state, it, info, usedLanes, tell, pad);
    fallbackLaneY = laneY;
    offer([{ x: it.start.x, y: laneY }, { x: it.goal.x, y: laneY }], laneY);
    const offerDiagLane = (rx, dx2, dy2) => {
      if (state.motion?.type === "shift" || usedLanes.length > 0) return;
      const spanX = Math.abs(dx2 - rx);
      const liftY = Math.max(Math.abs(laneY - it.start.y), Math.abs(laneY - it.goal.y));
      if (spanX < 2.2 || liftY < 3.6) return;
      const allStartsClear = (wps) => {
        let prev = it.start;
        const pts = [...wps, it.goal];
        for (let k = 0; k < pts.length; k++) {
          const cur = pts[k];
          for (const o of info) {
            if (o.id === it.id) continue;
            const ps = pointSegment(o.start, prev, cur);
            if (ps.d < MIN_DEFENDER_GAP - 0.02) {
              if (k === pts.length - 1 && ps.t > 0.90) continue;
              return false;
            }
          }
          prev = cur;
        }
        return true;
      };
      const tail = Math.abs(dx2 - it.goal.x) > 0.15 ? [{ x: dx2, y: dy2 }] : [];
      const head = Math.abs(rx - it.start.x) > 0.15 ? [{ x: rx, y: Math.max(state.los + 1.15, it.start.y) }] : [];
      for (const f1 of [0.3, 0.5]) {
        const wps = f1 === 0.5
          ? [...head, { x: (rx + dx2) * 0.5, y: laneY }, ...tail]
          : [...head, { x: lerp(rx, dx2, f1), y: laneY }, { x: lerp(rx, dx2, 1 - f1), y: laneY }, ...tail];
        if (allStartsClear(wps)) offer(wps, laneY);
      }
    };
    offerDiagLane(it.start.x, it.goal.x, Math.max(state.los + 1.15, it.goal.y));
    // If straight vertical rise or drop onto laneY is blocked by a defender
    // sitting right above start or goal (e.g. LCB over MIKE's gap or SS over
    // SAM's launch), step riseX / dropX cleanly around that blocker.
    const riseB = obs.filter((q) => hypot(q.x - it.start.x, q.y - it.start.y) >= MIN_DEFENDER_GAP - 0.02 && pointSegment(q, it.start, { x: it.start.x, y: laneY }).d < MIN_DEFENDER_GAP - 0.01);
    const dropB = obs.filter((q) => !q.startOnly && pointSegment(q, { x: it.goal.x, y: laneY }, it.goal).d < MIN_DEFENDER_GAP - 0.01);
    if (riseB.length || dropB.length) {
      const tightOff = MIN_DEFENDER_GAP + 0.05;
      const addGapMids = (xs, bs, skipStartOnly) => {
        for (const b of bs) {
          for (const q of obs) {
            if (skipStartOnly && q.startOnly) continue;
            const dx = Math.abs(q.x - b.x);
            if (dx >= 2 * MIN_DEFENDER_GAP - 0.04 && dx <= 2 * REALIGN_CLEAR + 0.1 && Math.abs(q.y - b.y) < 3.5) {
              xs.push(clamp((b.x + q.x) * 0.5, 1.5, FIELD_WIDTH - 1.5));
            }
          }
        }
        return xs;
      };
      const riseXs = riseB.length
        ? addGapMids(
            [
              clamp(Math.min(...riseB.map((q) => q.x)) - tightOff, 1.5, FIELD_WIDTH - 1.5),
              clamp(Math.min(...riseB.map((q) => q.x)) - REALIGN_CLEAR, 1.5, FIELD_WIDTH - 1.5),
              clamp(Math.max(...riseB.map((q) => q.x)) + tightOff, 1.5, FIELD_WIDTH - 1.5),
              clamp(Math.max(...riseB.map((q) => q.x)) + REALIGN_CLEAR, 1.5, FIELD_WIDTH - 1.5),
            ],
            riseB,
            false,
          )
        : [it.start.x];
      const dropXs = dropB.length
        ? addGapMids(
            [
              clamp(Math.min(...dropB.map((q) => q.x)) - tightOff, 1.5, FIELD_WIDTH - 1.5),
              clamp(Math.min(...dropB.map((q) => q.x)) - REALIGN_CLEAR, 1.5, FIELD_WIDTH - 1.5),
              clamp(Math.max(...dropB.map((q) => q.x)) + tightOff, 1.5, FIELD_WIDTH - 1.5),
              clamp(Math.max(...dropB.map((q) => q.x)) + REALIGN_CLEAR, 1.5, FIELD_WIDTH - 1.5),
            ],
            dropB,
            true,
          )
        : [it.goal.x];
      const sy = Math.max(state.los + 1.15, it.start.y);
      const gy = Math.max(state.los + 1.15, it.goal.y);
      const dropYs = gy < state.los + 2.45 ? [state.los + 2.45, Math.max(gy, state.los + 2.0), gy] : [gy];
      for (const rx of riseXs) {
        for (const dx2 of dropXs) {
          for (const dy2 of dropYs) {
            const pts = [];
            if (Math.abs(rx - it.start.x) > 0.15) pts.push({ x: rx, y: sy });
            pts.push({ x: rx, y: laneY }, { x: dx2, y: laneY });
            if (Math.abs(dx2 - it.goal.x) > 0.15) pts.push({ x: dx2, y: dy2 });
            offer(pts, laneY);
            offerDiagLane(rx, dx2, dy2);
          }
        }
      }
    }
  }

  // Side-bypass columns around actual path blockers: essential for vertical
  // moves (dx ~ 0) or tight box drops where going up to laneY would drop
  // straight back through safeties.
  const blockers = obs.filter((q) => pointSegment(q, it.start, it.goal).d < MIN_DEFENDER_GAP + 0.06);
  if (blockers.length) {
    const tightClear = MIN_DEFENDER_GAP + 0.16;
    const bMinX = Math.min(...blockers.map((q) => q.x));
    const bMaxX = Math.max(...blockers.map((q) => q.x));
    const bMidY = blockers.reduce((s, q) => s + q.y, 0) / blockers.length;
    const leftXs = [
      clamp(bMinX - tightClear, 1.5, FIELD_WIDTH - 1.5),
      clamp(bMinX - REALIGN_CLEAR, 1.5, FIELD_WIDTH - 1.5),
      clamp(Math.min(it.start.x, it.goal.x, bMinX) - REALIGN_CLEAR, 1.5, FIELD_WIDTH - 1.5),
      clamp(it.start.x - 1.5, 1.5, FIELD_WIDTH - 1.5),
    ];
    const rightXs = [
      clamp(bMaxX + tightClear, 1.5, FIELD_WIDTH - 1.5),
      clamp(bMaxX + REALIGN_CLEAR, 1.5, FIELD_WIDTH - 1.5),
      clamp(Math.max(it.start.x, it.goal.x, bMaxX) + REALIGN_CLEAR, 1.5, FIELD_WIDTH - 1.5),
      clamp(it.start.x + 1.5, 1.5, FIELD_WIDTH - 1.5),
    ];
    const startY = Math.max(state.los + 1.15, it.start.y);
    const midY = clamp((startY + it.goal.y) * 0.5, state.los + 1.15, state.los + 18.0);
    for (const sx of [...leftXs, ...rightXs]) {
      offer([{ x: sx, y: bMidY }]);
      offer([{ x: sx, y: midY }]);
      for (let off = 0; off <= 4.0; off += 0.4) {
        const ey = clamp(it.goal.y + off, state.los + 1.15, state.los + 18.0);
        offer([{ x: sx, y: startY }, { x: sx, y: ey }]);
        if (off > 0 && it.goal.y - off >= state.los + 1.15) {
          offer([{ x: sx, y: startY }, { x: sx, y: it.goal.y - off }]);
        }
      }
    }
  }

  if (best) return best;
  const laneY = fallbackLaneY ?? pickClearLaneY(state, it, info, usedLanes, tell);
  const wps = [{ x: it.start.x, y: laneY }, { x: it.goal.x, y: laneY }];
  return { wps, len: pathLen(wps), laneY };
}

function realignBudget(state) {
  const m = state.motion;
  const setBeat = m && m.type === "shift" ? SHIFT_SET_TIME : MOTION_SET_TIME;
  if (!m || m.done) return Math.max(0.45, setBeat - 0.12);
  const p = state.byId[m.id];
  let rem = 0;
  let cx = p.x;
  let cy = p.y;
  for (let i = m.idx; i < m.path.length; i++) {
    rem += hypot(m.path[i].x - cx, m.path[i].y - cy);
    cx = m.path[i].x;
    cy = m.path[i].y;
  }
  const spd = Math.max(4.5, p.attrs.speed || 8.0);
  return Math.max(0.45, rem / spd + setBeat - 0.35);
}

function buildRealignPlan(state, skipIds = null) {
  const tell = state.tell || 0;
  // Never freeze a transiently moving follower inside computeRealignGoals;
  // non-followers always aim for their true separated post-motion landmarks.
  const goals = computeRealignGoals(state, tell, null);
  const budget = Math.max(0.38, realignBudget(state) - 0.18);
  const info = state.defense.map((d) => {
    const start = { x: d.x, y: d.y };
    const skipped = !!(skipIds && skipIds.has(d.id));
    const goal = goals.get(d.id) || tellSpot(state, d, tell);
    const dist = skipped ? 0 : hypot(goal.x - start.x, goal.y - start.y);
    return { d, id: d.id, start, goal, dist, cross: false, laneY: null, wps: [], speed: 0, done: skipped || dist < 0.02 };
  });
  for (let i = 0; i < info.length; i++) {
    const a = info[i];
    if (a.done || a.dist < 1.2) continue;
    for (let j = 0; j < info.length; j++) {
      if (i === j) continue;
      const b = info[j];
      if (skipIds && skipIds.has(b.id)) continue;
      let blocked = false;
      if (b.done) {
        blocked = pointSegment(b.start, a.start, a.goal).d < REALIGN_PATH_HIT;
      } else {
        const aYields = a.dist > b.dist + 0.4 || (Math.abs(a.dist - b.dist) <= 0.4 && (a.start.y > b.start.y + 0.1 || (Math.abs(a.start.y - b.start.y) <= 0.1 && i > j)));
        if (aYields) {
          const dvs = Math.abs(a.dist - b.dist) > 1.5 ? [-0.15, 0, 0.15] : [0];
          for (const u of [0.15, 0.3, 0.45, 0.6, 0.75, 0.9]) {
            const ax = lerp(a.start.x, a.goal.x, u);
            const ay = lerp(a.start.y, a.goal.y, u);
            for (const dv of dvs) {
              const v = clamp(u + dv, 0, 1);
              const bx = lerp(b.start.x, b.goal.x, v);
              const by = lerp(b.start.y, b.goal.y, v);
              if (hypot(ax - bx, ay - by) < REALIGN_PATH_HIT) {
                blocked = true;
                break;
              }
            }
            if (blocked) break;
          }
          if (!blocked && a.dist > b.dist + 2.0) {
            const ps = pointSegment(b.goal, a.start, a.goal);
            if (ps.d < REALIGN_PATH_HIT && ps.t >= 0.35) blocked = true;
          }
        }
      }
      if (blocked) {
        a.cross = true;
        break;
      }
    }
    if (!a.cross && state.motion && !state.motion.done && state.motion.lanePlan) {
      const fPlan = state.motion.lanePlan;
      const f = state.byId[state.motion.followerId];
      const loX = Math.min(a.start.x, a.goal.x) - 6.0;
      const hiX = Math.max(a.start.x, a.goal.x) + 6.0;
      if (!f || (f.x >= loX && f.x <= hiX)) {
        for (const u of [0.05, 0.2, 0.35, 0.5, 0.65, 0.8, 0.95]) {
          const ax = lerp(a.start.x, a.goal.x, u);
          const ay = lerp(a.start.y, a.goal.y, u);
          if (ax >= fPlan.minX && ax <= fPlan.minX + (fPlan.n - 1) * fPlan.stepX && Math.abs(ay - sampleFollowerLane(fPlan, ax)) < REALIGN_PATH_HIT) {
            a.cross = true;
            break;
          }
        }
      }
    }
  }
  const crossers = info.filter((it) => !it.done && it.cross).sort((a, b) => a.start.y - b.start.y || b.dist - a.dist);
  const usedLanes = [];
  for (const it of crossers) {
    const loX = Math.min(it.start.x, it.goal.x) - 1.45;
    const hiX = Math.max(it.start.x, it.goal.x) + 1.45;
    const detour = planClearDetour(state, it, info, usedLanes, tell);
    it.laneY = detour.laneY;
    if (detour.laneY !== null) {
      const dir = Math.abs(it.goal.x - it.start.x) > 0.6 ? Math.sign(it.goal.x - it.start.x) : 0;
      usedLanes.push({ loX, hiX, laneY: detour.laneY, dir, startX: it.start.x, goalX: it.goal.x });
    }
    it.wps = detour.wps;
    const maxSpd = Math.min(8.8, it.d.attrs.speed * 0.96);
    it.speed = clamp(Math.max(4.8, detour.len / Math.min(budget, 1.40)), 4.8, maxSpd);
  }
  for (const it of info) {
    if (it.done || it.cross) continue;
    const maxSpd = Math.min(8.6, it.d.attrs.speed * 0.94);
    it.speed = clamp(Math.max(3.6, it.dist / Math.min(budget, 0.95)), 3.6, maxSpd);
  }
  const active = info.some((it) => !it.done);
  if (!active) {
    state.realign = null;
    return;
  }
  const byId = new Map();
  for (const it of info) {
    byId.set(it.id, { id: it.id, wps: it.wps, idx: 0, speed: it.speed, curSpd: hypot(it.d.vx || 0, it.d.vy || 0), done: it.done });
  }
  state.realign = { active: true, byId, goalTell: tell, goals };
}

function startMotionRealign(state) {
  const m = state.motion;
  if (!m || m.realignStarted) return;
  m.realignStarted = true;
  const p = state.byId[m.id];
  const dest = m.path[m.path.length - 1];
  const prevPos = new Map(state.defense.map((d) => [d.id, { x: d.x, y: d.y }]));
  const oldAssigns = new Map(state.defense.map((d) => [d.id, d.ai.assign]));
  const oldShow = new Map(state.defense.map((d) => [d.id, { x: d.show.x, y: d.show.y }]));
  const oldTruePre = new Map(state.defense.map((d) => [d.id, { x: d.truePre.x, y: d.truePre.y }]));
  const saveX = p.x;
  const saveY = p.y;
  p.x = dest.x;
  p.y = dest.y;
  setupDefense(state);
  const lockedIds = new Set();
  if (m.type !== "shift" && !m.bump) {
    // Preserve every pre-motion man assignment (not only the follower) by
    // bijectively swapping full jobs with whichever defender setupDefense
    // assigned to that target, so no zone/blitz role is dropped or duplicated.
    for (const d of state.defense) {
      const prev = oldAssigns.get(d.id);
      if (!prev || prev.t !== "man" || !prev.targetId) continue;
      if (d.ai.assign.t !== "man" || d.ai.assign.targetId !== prev.targetId) {
        const holder = state.defense.find((o) => o.id !== d.id && !lockedIds.has(o.id) && o.ai.assign.t === "man" && o.ai.assign.targetId === prev.targetId);
        if (holder) {
          const tmpA = d.ai.assign;
          const tmpS = d.show;
          const tmpT = d.truePre;
          d.ai.assign = holder.ai.assign;
          d.show = holder.show;
          d.truePre = holder.truePre;
          holder.ai.assign = tmpA;
          holder.show = tmpS;
          holder.truePre = tmpT;
        } else {
          d.ai.assign = prev;
          d.show = oldShow.get(d.id);
          d.truePre = oldTruePre.get(d.id);
        }
      }
      lockedIds.add(d.id);
    }
    if (m.read === "man" && m.followerId && m.type !== "return") {
      const f = state.byId[m.followerId];
      if (f && Math.abs(dest.x - state.ballX) > 3.0) {
        const fy = m.followY ?? f.y;
        const fx = clamp(dest.x + (dest.x < state.ballX ? 0.8 : -0.8), 1.3, FIELD_WIDTH - 1.3);
        f.show = { x: fx, y: fy };
        f.truePre = { x: fx, y: fy };
        lockedIds.add(f.id);
      } else if (f) {
        lockedIds.add(f.id);
      }
    }
  }
  tradeRealignJobs(state, prevPos, lockedIds);
  p.x = saveX;
  p.y = saveY;
  if (m.followerId) {
    const showItems = state.defense.map((d) => ({ id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: d.show.x, y: d.show.y }));
    const trueItems = state.defense.map((d) => ({ id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: d.truePre.x, y: d.truePre.y }));
    separateDefenders(showItems, { ballX: state.ballX, los: state.los });
    separateDefenders(trueItems, { ballX: state.ballX, los: state.los });
    for (let i = 0; i < state.defense.length; i++) {
      state.defense[i].show = { x: showItems[i].x, y: showItems[i].y };
      state.defense[i].truePre = { x: trueItems[i].x, y: trueItems[i].y };
    }
    if (state.disguised) separateTellPaths(state.defense, { ballX: state.ballX, los: state.los, fake: !!COVERAGES[state.coverageKey].fake });
  }
  const skipIds = m.followerId && !m.done ? new Set([m.followerId]) : null;
  if (m.followerId && !m.done) {
    const f = state.byId[m.followerId];
    if (f) {
      const tell = state.tell || 0;
      const planObs = [];
      for (const d of state.defense) {
        if (d.id === f.id) continue;
        const g = tellSpot(state, d, tell);
        const vacatedByF = m.type !== "orbit" && hypot(g.x - f.x, g.y - f.y) < MIN_DEFENDER_GAP + 0.35 && hypot(g.x - d.x, g.y - d.y) > 2.0;
        if (!vacatedByF) {
          planObs.push({ id: d.id, pos: d.pos, x: g.x, y: g.y });
          if (state.disguised && tell < 0.99) {
            const gFuture = tellSpot(state, d, Math.min(1, tell + 0.35));
            if (hypot(gFuture.x - g.x, gFuture.y - g.y) > 0.12) {
              planObs.push({ id: d.id, pos: d.pos, x: gFuture.x, y: gFuture.y });
            }
          }
        }
        if (hypot(g.x - d.x, g.y - d.y) > 0.25 && Math.abs(d.x - f.x) < 2.2) {
          planObs.push({ id: d.id, pos: d.pos, x: d.x, y: d.y });
        }
      }
      const fGoal = tellSpot(state, f, tell);
      const updated = planFollowerLane(state, f, m, planObs, fGoal);
      if (updated) m.lanePlan = updated;
    }
  }
  buildRealignPlan(state, skipIds);
}

function rerouteDefender(state, ra, d, re, goal, tell, activeFollower) {
  const obs = state.defense.filter((o) => o.id !== d.id && o.id !== activeFollower);
  const segClear = (a, b, pad = -0.02) => !obs.some((o) => pointSegment(o, a, b).d < MIN_DEFENDER_GAP + pad);
  const ptClear = (x, y) => !obs.some((o) => hypot(o.x - x, o.y - y) < MIN_DEFENDER_GAP + 0.04);
  const pathClear = (wps) => {
    let prev = d;
    for (const w of wps) {
      if (!segClear(prev, w)) return false;
      prev = w;
    }
    return segClear(prev, goal);
  };
  const pathLen = (wps) => {
    let prev = d;
    let len = 0;
    for (const w of wps) {
      len += hypot(w.x - prev.x, w.y - prev.y);
      prev = w;
    }
    return len + hypot(goal.x - prev.x, goal.y - prev.y);
  };
  re.reroutes = (re.reroutes || 0) + 1;
  re.idx = 0;
  re.stuck = 0;
  re.noProgT = 0;
  re.bestDist = Infinity;
  re.speed = Math.min(d.attrs.speed * 0.98, Math.max(re.speed, 8.2));
  if (segClear(d, goal)) {
    re.wps = [];
    return;
  }
  const near = obs.filter((o) => hypot(o.x - d.x, o.y - d.y) < 3.5 || pointSegment(o, d, goal).d < REALIGN_CLEAR);
  const cands = [];
  const addCand = (wps) => {
    const clean = [];
    let prev = d;
    for (const w of wps) {
      if (hypot(w.x - prev.x, w.y - prev.y) > 0.25 && hypot(w.x - goal.x, w.y - goal.y) > 0.25) {
        clean.push({ x: clamp(w.x, 1.4, FIELD_WIDTH - 1.4), y: clamp(w.y, state.los + 1.0, state.los + 19.2) });
        prev = clean[clean.length - 1];
      }
    }
    if (pathClear(clean)) cands.push({ wps: clean, len: pathLen(clean) });
  };

  // Candidate family 1: side-bypass arcs and columns left and right of blockers,
  // preferring tight bypasses around the actual path blockers first.
  const pathBlockers = obs.filter((o) => pointSegment(o, d, goal).d < REALIGN_CLEAR);
  const tightClear = MIN_DEFENDER_GAP + 0.16;
  const leftXs = [];
  const rightXs = [];
  if (pathBlockers.length) {
    const bMinX = Math.min(...pathBlockers.map((o) => o.x));
    const bMaxX = Math.max(...pathBlockers.map((o) => o.x));
    leftXs.push(bMinX - tightClear, bMinX - REALIGN_CLEAR);
    rightXs.push(bMaxX + tightClear, bMaxX + REALIGN_CLEAR);
  }
  if (near.length) {
    leftXs.push(Math.min(d.x, ...near.map((o) => o.x)) - REALIGN_CLEAR, Math.min(d.x, goal.x, ...near.map((o) => o.x)) - 2.0);
    rightXs.push(Math.max(d.x, ...near.map((o) => o.x)) + REALIGN_CLEAR, Math.max(d.x, goal.x, ...near.map((o) => o.x)) + 2.0);
  } else {
    leftXs.push(d.x - 1.8);
    rightXs.push(d.x + 1.8);
  }
  const bMidY = pathBlockers.length
    ? pathBlockers.reduce((s, o) => s + o.y, 0) / pathBlockers.length
    : (d.y + goal.y) * 0.5;
  for (const rawX of [...leftXs, ...rightXs]) {
    const sx = clamp(rawX, 1.5, FIELD_WIDTH - 1.5);
    addCand([{ x: sx, y: bMidY }]);
    addCand([{ x: sx, y: (d.y + goal.y) * 0.5 }]);
    const startY = Math.max(state.los + 1.15, d.y);
    for (let dyOff = 0; dyOff <= 5.6; dyOff += 0.4) {
      const ey = clamp(goal.y + dyOff, state.los + 1.15, state.los + 18.0);
      addCand([{ x: sx, y: startY }, { x: sx, y: ey }]);
      if (dyOff > 0) {
        const eyLo = goal.y - dyOff;
        if (eyLo >= state.los + 1.15) addCand([{ x: sx, y: startY }, { x: sx, y: eyLo }]);
      }
      if (cands.length >= 10) break;
    }
  }

  // Candidate family 2: upfield shelf vertical-alley drop straight onto goal.x.
  const maxNearY = near.length ? Math.max(d.y, goal.y, ...near.map((o) => o.y)) : Math.max(d.y, goal.y);
  const beforeShelf = cands.length;
  for (let add = 0; add <= 5.0; add += 0.5) {
    const sy = clamp(Math.max(goal.y + 1.85, maxNearY + REALIGN_CLEAR) + add, state.los + 2.6, state.los + 18.5);
    if (!ptClear(goal.x, sy)) continue;
    addCand([{ x: d.x, y: sy }, { x: goal.x, y: sy }]);
    for (const rawX of [leftXs[0], rightXs[0]]) {
      const sx = clamp(rawX, 1.5, FIELD_WIDTH - 1.5);
      addCand([{ x: sx, y: Math.max(state.los + 1.15, d.y) }, { x: sx, y: sy }, { x: goal.x, y: sy }]);
    }
    if (cands.length > beforeShelf) break;
  }

  // Candidate family 3: horizontal clear laneY above or below blockers.
  const info = state.defense.map((o) => ({
    d: o,
    id: o.id,
    start: { x: o.x, y: o.y },
    goal: ra.goals.get(o.id) || tellSpot(state, o, tell),
  }));
  const laneY = pickClearLaneY(state, { id: d.id, start: { x: d.x, y: d.y }, goal }, info, [], tell, 0.08, re.lastLaneY ?? null);
  re.lastLaneY = laneY;
  addCand([{ x: d.x, y: laneY }, { x: goal.x, y: laneY }]);

  if (cands.length) {
    cands.sort((a, b) => a.len - b.len);
    const pick = cands[Math.min(cands.length - 1, re.reroutes > 2 ? (re.reroutes - 1) % Math.min(3, cands.length) : 0)];
    re.wps = pick.wps;
    re.avoidId = null;
    re.avoidSign = 0;
    re.avoidTimer = 0;
    return;
  }
  const sideX = clamp(re.reroutes % 2 === 1 ? leftXs[0] : rightXs[0], 1.5, FIELD_WIDTH - 1.5);
  re.wps = [{ x: sideX, y: Math.max(state.los + 1.2, d.y) }, { x: sideX, y: laneY }, { x: goal.x, y: laneY }];
  re.avoidId = null;
  re.avoidSign = 0;
  re.avoidTimer = 0;
}

// A man who has settled may stand a hair off his own goal, too near it to
// be woken and near enough to crowd a neighbour's. The neighbour's goal
// moves just clear of him, or he would wait beside it for good.
function clearOfSettled(state, ra, d, activeFollower) {
  const g = ra.goals.get(d.id);
  if (!g) return;
  for (let pass = 0; pass < 4; pass++) {
    let moved = false;
    for (const o of state.defense) {
      if (o === d || o.id === activeFollower || !(ra.byId.get(o.id)?.done ?? true)) continue;
      const dx = g.x - o.x;
      const dy = g.y - o.y;
      const gap = hypot(dx, dy);
      if (gap >= MIN_DEFENDER_GAP - 1e-3 || gap < 1e-4) continue;
      const k = (MIN_DEFENDER_GAP + 0.004) / gap;
      g.x = o.x + dx * k;
      g.y = o.y + dy * k;
      moved = true;
    }
    if (!moved) return;
  }
}

function stepShiftRealign(state, dt) {
  const ra = state.realign;
  if (!ra || !ra.active) return;
  ra.elapsed = (ra.elapsed || 0) + dt;
  const tell = state.tell || 0;
  const m = state.motion;
  const activeFollower = m && !m.done && m.followerId ? m.followerId : null;
  if (ra.goalTell !== tell || !ra.goals) {
    ra.goals = computeRealignGoals(state, tell, null);
    ra.goalTell = tell;
    for (const re of ra.byId.values()) {
      if (!re.done) {
        re.bestDist = Infinity;
        re.noProgT = 0;
        re.avoidId = null;
        re.avoidSign = 0;
        re.avoidTimer = 0;
      }
    }
  }
  const prev = state.defense.map((d) => ({
    x: d.x,
    y: d.y,
    vx: d.vx || 0,
    vy: d.vy || 0,
    spd: ra.byId.get(d.id)?.curSpd ?? hypot(d.vx || 0, d.vy || 0),
  }));
  const arrived = new Set();
  const brakingRev = new Map();
  for (const d of state.defense) {
    const re = ra.byId.get(d.id);
    if (!re || re.done) continue;
    if (re.curSpd === undefined) re.curSpd = hypot(d.vx || 0, d.vy || 0);
    if (re.curSpd < 0.01 && d.lastTellStepT !== undefined && state.t - d.lastTellStepT < 0.10) {
      d.vx = 0;
      d.vy = 0;
      continue;
    }
    clearOfSettled(state, ra, d, activeFollower);
    const goal = ra.goals.get(d.id) || tellSpot(state, d, tell);
    while (re.idx < re.wps.length && hypot(re.wps[re.idx].x - d.x, re.wps[re.idx].y - d.y) < 0.45) {
      re.idx += 1;
      re.bestDist = Infinity;
      re.noProgT = 0;
    }
    if (
      re.idx < re.wps.length &&
      hypot(goal.x - d.x, goal.y - d.y) < 1.05 &&
      !state.defense.some((o) => o.id !== d.id && pointSegment(o, d, goal).d < MIN_DEFENDER_GAP + 0.06)
    ) {
      re.idx = re.wps.length;
      re.bestDist = Infinity;
      re.noProgT = 0;
    }
    const finalLeg = re.idx >= re.wps.length;
    const wp = finalLeg ? goal : re.wps[re.idx];
    const dx = wp.x - d.x;
    const dy = wp.y - d.y;
    const dist = hypot(dx, dy);
    if (finalLeg) {
      const clearGoal = !state.defense.some((o) => o.id !== d.id && hypot(o.x - goal.x, o.y - goal.y) < MIN_DEFENDER_GAP - 1e-3);
      if (dist <= 0.015 && clearGoal) {
        d.x = goal.x;
        d.y = goal.y;
        // Decelerate smoothly below SWAY.still[0] (0.5 yd/s) before zeroing
        // velocity so gameday's idle sway never snaps in one frame on arrival.
        if (re.curSpd > 0.50) {
          re.curSpd = Math.max(0, re.curSpd - 11.5 * dt);
          if (re.curSpd > 0.50) {
            const vMag = hypot(d.vx || 0, d.vy || 0);
            if (vMag > 1e-4) {
              d.vx = (d.vx / vMag) * re.curSpd;
              d.vy = (d.vy / vMag) * re.curSpd;
            } else {
              d.vx = 0;
              d.vy = 0;
              re.curSpd = 0;
            }
            d.facing = rotateToward(d.facing, -Math.PI / 2, 18.0 * dt);
            arrived.add(d.id);
            continue;
          }
        }
        re.curSpd = 0;
        d.vx = 0;
        d.vy = 0;
        d.facing = rotateToward(d.facing, -Math.PI / 2, 18.0 * dt);
        if (Math.abs(angleDiff(d.facing, -Math.PI / 2)) < 1e-4) {
          d.facing = -Math.PI / 2;
          re.done = true;
        } else {
          arrived.add(d.id);
        }
        continue;
      }
    }
    // Check if wedged or stalled on ANY leg (including intermediate waypoints).
    // Do not hijack into a wide detour when the only blocker ahead is the
    // transiently passing motion follower.
    if (((re.stuck || 0) >= 0.22 || (re.noProgT || 0) >= 0.28) && dist > 0.015) {
      const fObj = activeFollower ? state.byId[activeFollower] : null;
      const followerMoving = !!(fObj && hypot(fObj.vx || 0, fObj.vy || 0) > 1.2);
      const followerBlocking = followerMoving && pointSegment(fObj, d, wp).d < 1.8 && hypot(fObj.x - d.x, fObj.y - d.y) < 3.0;
      const staticBlocking = state.defense.some((o) => o.id !== d.id && o.id !== activeFollower && hypot(o.x - d.x, o.y - d.y) < 2.6 && pointSegment(o, d, wp).d < 1.55);
      if (!followerBlocking || staticBlocking) {
        rerouteDefender(state, ra, d, re, goal, tell, activeFollower);
      } else {
        re.noProgT = 0;
        re.stuck = 0;
      }
    }
    const legFinal = re.idx >= re.wps.length;
    const legWp = legFinal ? goal : re.wps[re.idx];
    const ldx = legWp.x - d.x;
    const ldy = legWp.y - d.y;
    const ldist = hypot(ldx, ldy);
    if (ldist < 1e-4) continue;
    let ux = ldx / ldist;
    let uy = ldy / ldist;
    const isTightDrop = !legFinal && re.idx === re.wps.length - 1 && Math.abs(ldx) < 0.45 && ldy < -0.45;
    const clearHome =
      (legFinal && ldist < 3.5 && !state.defense.some((o) => o.id !== d.id && pointSegment(o, d, goal).d < MIN_DEFENDER_GAP - 0.02)) ||
      (isTightDrop &&
        ldist < 4.2 &&
        !state.defense.some((o) => {
          if (o.id === d.id) return false;
          if (pointSegment(o, d, legWp).d < MIN_DEFENDER_GAP - 0.02) return true;
          const oSpd = hypot(o.vx || 0, o.vy || 0);
          if (oSpd > 0.8 && hypot(o.x - d.x, o.y - d.y) < 2.25) {
            const relX = d.x - o.x;
            const relY = d.y - o.y;
            if ((o.vx * relX + o.vy * relY) / oSpd > -0.3) return true;
          }
          return false;
        }));
    let ax = 0;
    let ay = 0;
    if (!clearHome) {
      let bestO = null;
      let bestScore = -1;
      const blockers = [];
      const perpLim = legFinal ? MIN_DEFENDER_GAP + 0.04 : 1.38;
      for (const o of state.defense) {
        if (o.id === d.id) continue;
        const ox = o.x - d.x;
        const oy = o.y - d.y;
        const od = hypot(ox, oy);
        const isFollow = o.id === activeFollower;
        const range = isFollow ? 3.1 : 2.35;
        if (od > range || od < 1e-4) continue;
        const nx = ox / od;
        const ny = oy / od;
        const ahead = nx * ux + ny * uy;
        if (isFollow && hypot(o.vx || 0, o.vy || 0) > 1.5 && od < 2.25) {
          // Give the crossing man follower clean right-of-way so a realigner
          // never locks head-on with him, without pushing the realigner yards
          // off his landmark.
          const relX = d.x - o.x;
          const relY = d.y - o.y;
          const fSpd = hypot(o.vx, o.vy);
          const approaching = (o.vx * relX + o.vy * relY) / fSpd > -0.3;
          const perpF = Math.abs(-o.vy * relX + o.vx * relY) / fSpd;
          if (approaching && perpF < 1.38) {
            const yieldY = legFinal && d.y < o.y - 0.35 && d.y > state.los + 2.4 ? -1 : 1;
            const fw = clamp((2.25 - od) / 1.0, 0, 1.8);
            ay += yieldY * 1.6 * fw;
            ax += -nx * 0.35 * fw;
            continue;
          }
        }
        if (ahead <= 0.05) continue;
        const perp = Math.abs(-ny * ux + nx * uy) * od;
        if (perp > perpLim) continue;
        if (legFinal && hypot(o.x - goal.x, o.y - goal.y) >= MIN_DEFENDER_GAP - 0.02 && od > ldist + 0.05) continue;
        const w = clamp((2.35 - od) / 1.15, 0, 1.8) * (0.4 + ahead);
        blockers.push({ o, nx, ny, w });
        if (w > bestScore) {
          bestScore = w;
          bestO = { o, nx, ny };
        }
      }
      if (bestO) {
        if (re.wallTimer > 0) re.wallTimer = Math.max(0, re.wallTimer - dt);
        if (blockers.length >= 2 && re.wallTimer <= 0) {
          if (Math.abs(uy) > Math.abs(ux)) {
            const meanBx = blockers.reduce((s, b) => s + b.o.x, 0) / blockers.length;
            const outX = Math.abs(ldx) > 0.6 ? Math.sign(ldx) : (Math.abs(d.x - meanBx) > 0.15 ? Math.sign(d.x - meanBx) : (goal.x < state.ballX ? -1 : 1));
            re.wallDir = { x: outX, y: 0 };
          } else {
            re.wallDir = { x: 0, y: 1 };
          }
          re.wallTimer = 0.35;
        }
        const dir = re.wallTimer > 0 && re.wallDir ? re.wallDir : { x: ux, y: uy };
        const cross = -bestO.ny * dir.x + bestO.nx * dir.y;
        const holdLatch = re.avoidId === bestO.o.id && re.avoidSign && Math.abs(cross) < 0.35;
        const sign = holdLatch ? re.avoidSign : (cross >= 0 ? 1 : -1);
        re.avoidId = bestO.o.id;
        re.avoidSign = sign;
        re.avoidTimer = 0.25;
        for (const b of blockers) {
          let tx = -b.ny * sign;
          let ty = b.nx * sign;
          if (d.y < state.los + 1.6 && ty < -0.35) {
            tx = -tx;
            ty = -ty;
          }
          ax += (tx * 1.15 - b.nx * 0.45) * b.w;
          ay += (ty * 1.15 - b.ny * 0.45) * b.w;
        }
      } else {
        re.wallTimer = 0;
        re.wallDir = null;
        if (re.avoidTimer > 0) {
          re.avoidTimer = Math.max(0, re.avoidTimer - dt);
          if (re.avoidTimer <= 0) {
            re.avoidId = null;
            re.avoidSign = 0;
          }
        }
      }
    } else if (re.avoidTimer > 0) {
      re.avoidTimer = Math.max(0, re.avoidTimer - dt);
      if (re.avoidTimer <= 0) {
        re.avoidId = null;
        re.avoidSign = 0;
      }
    }
    if (ax || ay) {
      const sx = ux + ax;
      const sy = uy + ay;
      const sn = hypot(sx, sy);
      if (sn > 1e-4) {
        ux = sx / sn;
        uy = sy / sn;
      }
    }
    // Two-tier kinematic speed ramp: cross SWAY.still ([0.5, 1.5] yd/s) at
    // <= 11.5 yd/s^2 (max 1-frame sway delta ~0.038 yd < 0.05 yd) on launch
    // and arrival so idle sway fades cleanly without snaps, brake before
    // reversing > 110 deg at speed, and cap speed below backpedal sprint
    // until hips open on fast upfield bails.
    let wantSpd = re.speed;
    if (legFinal) {
      const dLow = (1.65 * 1.65) / (2 * 11.0); // 0.124 yd braking zone across SWAY.still ([0.5, 1.5])
      const brakeSpd = ldist <= dLow
        ? Math.sqrt(Math.max(0, 2 * 11.0 * ldist))
        : Math.sqrt(1.65 * 1.65 + 2 * 26.0 * (ldist - dLow));
      wantSpd = Math.min(wantSpd, brakeSpd);
    }
    const pvx = d.vx || 0;
    const pvy = d.vy || 0;
    const pSpd = hypot(pvx, pvy);
    const cosAlign = pSpd > 0.25 ? (pvx * ux + pvy * uy) / pSpd : 1;
    if (pSpd > 1.95 && cosAlign < -0.96) {
      brakingRev.set(d.id, atan2(uy, ux));
      re.curSpd = Math.max(1.85, pSpd - 75.0 * dt);
      const bx = pvx / pSpd;
      const by = pvy / pSpd;
      d.x = clamp(d.x + bx * re.curSpd * dt, 1.25, FIELD_WIDTH - 1.25);
      d.y = Math.max(state.los + 0.5, d.y + by * re.curSpd * dt);
    } else if (pSpd > 1.95 && cosAlign < -0.48) {
      const curA = atan2(pvy, pvx);
      const wantA = atan2(uy, ux);
      const stepA = rotateToward(curA, wantA, 1.00);
      re.curSpd = Math.min(wantSpd, pSpd);
      const stepLen = Math.min(ldist, re.curSpd * dt);
      d.x = clamp(d.x + cos(stepA) * stepLen, 1.25, FIELD_WIDTH - 1.25);
      d.y = Math.max(state.los + 0.5, d.y + sin(stepA) * stepLen);
    } else {
      if (Math.abs(angleDiff(d.facing, atan2(uy, ux))) > 2.00 && wantSpd > 4.9) {
        wantSpd = 4.9;
      }
      const maxAcc = (re.curSpd < 1.65 ? 11.5 : 28.0) * dt;
      const maxDec = (re.curSpd < 1.70 ? 11.5 : 30.0) * dt;
      if (wantSpd > re.curSpd) re.curSpd = Math.min(wantSpd, re.curSpd + maxAcc);
      else re.curSpd = Math.max(wantSpd, re.curSpd - maxDec);
      const stepLen = Math.min(ldist, Math.max(0.002, re.curSpd * dt));
      d.x = clamp(d.x + ux * stepLen, 1.25, FIELD_WIDTH - 1.25);
      d.y = Math.max(state.los + 0.5, d.y + uy * stepLen);
    }
  }
  const gap = MIN_DEFENDER_GAP;
  for (let pass = 0; pass < 16; pass++) {
    let moved = false;
    for (let i = 0; i < state.defense.length; i++) {
      const a = state.defense[i];
      const actA = !(ra.byId.get(a.id)?.done ?? true);
      for (let j = i + 1; j < state.defense.length; j++) {
        const b = state.defense[j];
        const actB = !(ra.byId.get(b.id)?.done ?? true);
        if (!actA && !actB) continue;
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const dist = hypot(dx, dy);
        if (dist >= gap - 1e-3) continue;
        const ux = dist > 1e-4 ? dx / dist : 0;
        const uy = dist > 1e-4 ? dy / dist : 1;
        const need = gap - dist + 0.002;
        if (actA !== actB) {
          const mover = actA ? a : b;
          const sgn = actA ? -1 : 1;
          mover.x = clamp(mover.x + sgn * ux * need, 1.25, FIELD_WIDTH - 1.25);
          mover.y = Math.max(state.los + 0.5, mover.y + sgn * uy * need);
          const anchor = actA ? b : a;
          const rem = hypot(mover.x - anchor.x, mover.y - anchor.y);
          if (rem < gap - 1e-3) {
            const needDy = Math.sqrt(Math.max(0, gap * gap - (mover.x - anchor.x) * (mover.x - anchor.x)));
            mover.y = anchor.y + needDy;
          }
        } else {
          const push = need / 2;
          a.x = clamp(a.x - ux * push, 1.25, FIELD_WIDTH - 1.25);
          a.y = Math.max(state.los + 0.5, a.y - uy * push);
          b.x = clamp(b.x + ux * push, 1.25, FIELD_WIDTH - 1.25);
          b.y = Math.max(state.los + 0.5, b.y + uy * push);
        }
        moved = true;
      }
    }
    if (!moved) break;
  }
  // Never allow pairwise separation to pop an active realigner past his own
  // per-tick speed cap while keeping every pair at least MIN_DEFENDER_GAP apart.
  let anyFast = false;
  for (let i = 0; i < state.defense.length; i++) {
    const d = state.defense[i];
    if (ra.byId.get(d.id)?.done ?? true) continue;
    const maxStep = Math.min(8.85, d.attrs.speed) * dt;
    const dx = d.x - prev[i].x;
    const dy = d.y - prev[i].y;
    const far = hypot(dx, dy);
    if (far > maxStep + 1e-4) {
      d.x = prev[i].x + (dx / far) * maxStep;
      d.y = Math.max(state.los + 0.5, prev[i].y + (dy / far) * maxStep);
      anyFast = true;
    } else {
      const pvMag = hypot(prev[i].vx, prev[i].vy);
      if (pvMag >= 1.95 && far > 1.80 * dt + 1e-4 && (dx * prev[i].vx + dy * prev[i].vy) / (far * pvMag) < -0.45) {
        const cap = 1.80 * dt;
        d.x = prev[i].x + (dx / far) * cap;
        d.y = Math.max(state.los + 0.5, prev[i].y + (dy / far) * cap);
        anyFast = true;
      }
    }
  }
  for (let i = 0; i < state.defense.length; i++) {
    for (let j = i + 1; j < state.defense.length; j++) {
      if (hypot(state.defense[j].x - state.defense[i].x, state.defense[j].y - state.defense[i].y) < gap - 1e-3) {
        if (!(ra.byId.get(state.defense[i].id)?.done ?? true) || !(ra.byId.get(state.defense[j].id)?.done ?? true)) anyFast = true;
      }
    }
  }
  if (anyFast) {
    for (let iter = 0; iter < 12; iter++) {
      const bad = new Set();
      for (let i = 0; i < state.defense.length; i++) {
        for (let j = i + 1; j < state.defense.length; j++) {
          if (hypot(state.defense[j].x - state.defense[i].x, state.defense[j].y - state.defense[i].y) < gap - 1e-3) {
            if (!(ra.byId.get(state.defense[i].id)?.done ?? true)) bad.add(i);
            if (!(ra.byId.get(state.defense[j].id)?.done ?? true)) bad.add(j);
          }
        }
      }
      if (!bad.size) break;
      const shrink = iter < 8 ? 0.6 : 0;
      for (const i of bad) {
        const d = state.defense[i];
        d.x = prev[i].x + (d.x - prev[i].x) * shrink;
        d.y = prev[i].y + (d.y - prev[i].y) * shrink;
      }
    }
  }
  let anyLeft = false;
  for (let i = 0; i < state.defense.length; i++) {
    const d = state.defense[i];
    const re = ra.byId.get(d.id);
    if (!re || re.done) continue;
    anyLeft = true;
    if (arrived.has(d.id)) continue;
    const prevSpd = prev[i].spd;
    const vx = (d.x - prev[i].x) / dt;
    const vy = (d.y - prev[i].y) / dt;
    const vNow = hypot(vx, vy);
    let drawSpd = vNow;
    if (vNow < 1.65 && prevSpd > vNow + 11.5 * dt) drawSpd = prevSpd - 11.5 * dt;
    else if (prevSpd < 1.65 && vNow > prevSpd + 11.5 * dt) drawSpd = prevSpd + 11.5 * dt;
    const sepBounce = prevSpd > 0.8 && vNow < prevSpd * 0.5 && vx * prev[i].vx + vy * prev[i].vy < 0;
    if (vNow > 1e-4 && !sepBounce) {
      d.vx = (vx / vNow) * drawSpd;
      d.vy = (vy / vNow) * drawSpd;
    } else if (drawSpd > 1e-4) {
      const oldM = hypot(prev[i].vx, prev[i].vy);
      if (oldM > 1e-4) {
        d.vx = (prev[i].vx / oldM) * drawSpd;
        d.vy = (prev[i].vy / oldM) * drawSpd;
      } else {
        d.vx = 0;
        d.vy = 0;
        drawSpd = 0;
      }
    } else {
      d.vx = 0;
      d.vy = 0;
    }
    re.curSpd = drawSpd;
    re.stuck = hypot(d.x - prev[i].x, d.y - prev[i].y) < 0.008 ? (re.stuck || 0) + dt : 0;
    const gNow = ra.goals.get(d.id) || tellSpot(state, d, tell);
    const wpNow = re.idx < re.wps.length ? re.wps[re.idx] : gNow;
    const dWp = hypot(wpNow.x - d.x, wpNow.y - d.y);
    const dGoal = hypot(gNow.x - d.x, gNow.y - d.y);
    if (dWp > 0.1) {
      if (dWp < (re.bestDist ?? Infinity) - 0.04) {
        re.bestDist = dWp;
        re.noProgT = 0;
      } else if (!brakingRev.has(d.id) && (vNow >= 1.2 || dWp > 0.85)) {
        re.noProgT = (re.noProgT || 0) + dt;
      }
    } else {
      re.bestDist = Infinity;
      re.noProgT = 0;
    }
    // Face the direction of travel whenever moving faster than a shuffle or
    // launching a fast upfield bail (opening hips early so neither a high-speed
    // backpedal crouch nor a crab-shuffle ever renders), keeping slow/short
    // backpedals squared to the line and turning cleanly back to the LOS on
    // final arrival.
    const backpedaling = Math.abs(angleDiff(d.facing, -Math.PI / 2)) < 0.45;
    const fastBail = re.speed >= 4.0 && (re.idx < re.wps.length || dGoal > 1.0);
    const pureBackpedal =
      !fastBail &&
      vy > 0 &&
      Math.abs(vx) < vy * (backpedaling ? 0.55 : 0.40) &&
      vNow < (backpedaling ? 3.4 : 2.8);
    const arriving = re.idx >= re.wps.length && dGoal < 0.90 && vNow < 4.5;
    const brakeFace = brakingRev.get(d.id);
    const wantFace = brakeFace !== undefined
      ? brakeFace
      : !pureBackpedal && !arriving && vNow > 0.12 && (re.idx < re.wps.length || dGoal > 0.35 || vNow > 2.4)
        ? atan2(vy, vx)
        : -Math.PI / 2;
    const faceErr = angleDiff(d.facing, wantFace);
    const turnSpd = arriving ? 16.0 : Math.abs(faceErr) > 1.2 ? 20.0 : 15.0;
    if (Math.abs(faceErr) > 2.75 && Math.abs(angleDiff(d.facing, -Math.PI / 2)) > 0.6 && Math.abs(angleDiff(d.facing, -Math.PI / 2)) < 2.6) {
      d.facing = rotateToward(d.facing, -Math.PI / 2, turnSpd * dt);
    } else {
      d.facing = rotateToward(d.facing, wantFace, turnSpd * dt);
    }
  }
  if (!anyLeft) {
    ra.active = false;
    state.realign = null;
  }
}

function stepTellTick(state, tell) {
  const ra = state.realign && state.realign.active ? state.realign : null;
  const skip = (d) =>
    (state.motion && !state.motion.done && (d.id === state.motion.followerId || state.motion.settle)) ||
    (ra && !(ra.byId.get(d.id)?.done ?? true));
  const orig = state.defense.map((d) => ({ x: d.x, y: d.y }));
  const next = state.defense.map((d) => ({
    id: d.id,
    role: d.role,
    pos: d.pos,
    assign: d.ai.assign,
    x: d.x,
    y: d.y,
    moved: false,
  }));
  for (let i = 0; i < state.defense.length; i++) {
    const d = state.defense[i];
    if (skip(d)) continue;
    const at = tellSpot(state, d, tell);
    const far = hypot(at.x - d.x, at.y - d.y);
    const f = far > TELL_STEP_MAX ? TELL_STEP_MAX / far : 1;
    if (far > 1e-4) {
      next[i].x = d.x + (at.x - d.x) * f;
      next[i].y = d.y + (at.y - d.y) * f;
      next[i].moved = true;
    }
  }
  const hasOverlap = (pts) => {
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        if (hypot(pts[j].x - pts[i].x, pts[j].y - pts[i].y) < MIN_DEFENDER_GAP - 1e-4) return true;
      }
    }
    return false;
  };
  if (hasOverlap(next)) {
    const fixedIds = new Set(next.filter((it, i) => !it.moved || skip(state.defense[i])).map((it) => it.id));
    separateDefenders(next, { ballX: state.ballX, los: state.los, fixedIds });
    // Never move skipped defenders (active realigners or follower); if a
    // non-skipped mover still crowds a skipped defender, let the shrink loop
    // below pull only that non-skipped mover back toward orig.
    const skipIds = new Set(state.defense.filter((d) => skip(d)).map((d) => d.id));
    if (hasOverlap(next)) separateDefenders(next, { ballX: state.ballX, los: state.los, fixedIds: skipIds });
  }
  // Cap every mover's total displacement — including any separation kick — at
  // TELL_STEP_MAX (1.20 yd < gameday's 1.50 yd STEP.most) while keeping all
  // pairs separated by at least MIN_DEFENDER_GAP.
  let anyOver = false;
  for (let i = 0; i < next.length; i++) {
    if (skip(state.defense[i])) continue;
    const dx = next[i].x - orig[i].x;
    const dy = next[i].y - orig[i].y;
    const far = hypot(dx, dy);
    if (far > TELL_STEP_MAX + 1e-4) {
      const s = TELL_STEP_MAX / far;
      next[i].x = orig[i].x + dx * s;
      next[i].y = orig[i].y + dy * s;
      anyOver = true;
    }
  }
  if (anyOver || hasOverlap(next)) {
    for (let iter = 0; iter < 16 && hasOverlap(next); iter++) {
      const bad = new Set();
      for (let i = 0; i < next.length; i++) {
        for (let j = i + 1; j < next.length; j++) {
          if (hypot(next[j].x - next[i].x, next[j].y - next[i].y) < MIN_DEFENDER_GAP - 1e-4) {
            if (!skip(state.defense[i])) bad.add(i);
            if (!skip(state.defense[j])) bad.add(j);
          }
        }
      }
      if (!bad.size) break;
      const shrink = iter < 12 ? 0.65 : 0;
      for (const i of bad) {
        next[i].x = orig[i].x + (next[i].x - orig[i].x) * shrink;
        next[i].y = orig[i].y + (next[i].y - orig[i].y) * shrink;
      }
    }
  }
  let anyMoved = false;
  for (let i = 0; i < state.defense.length; i++) {
    const d = state.defense[i];
    if (skip(d)) continue;
    const movedFar = hypot(next[i].x - orig[i].x, next[i].y - orig[i].y);
    if (movedFar > 1e-4) anyMoved = true;
    if (movedFar > 0.02) d.lastTellStepT = state.t;
    d.x = next[i].x;
    d.y = next[i].y;
    d.vx = 0;
    d.vy = 0;
  }
  if (anyMoved) state.lastTellStepT = state.t;
}

function postMotionTargets(state, m) {
  const liveItems = state.defense.map((d) => ({ id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: d.x, y: d.y }));
  const stationary = new Set(state.defense.filter((d) => d.id !== m.followerId).map((d) => d.id));
  separateDefenders(liveItems, { ballX: state.ballX, los: state.los, fixedIds: stationary });
  separateDefenders(liveItems, { ballX: state.ballX, los: state.los });
  return liveItems;
}

function rotatePresnapFront(cur, target, losFace, maxStep) {
  const d = angleDiff(cur, target);
  if (Math.abs(d) <= maxStep) return target;
  const toBack = angleDiff(cur, -losFace);
  if (
    Math.abs(d) > 2.1 &&
    Math.abs(toBack) > 0.05 &&
    Math.abs(angleDiff(cur, losFace)) > 0.25 &&
    toBack * d > 0 &&
    Math.abs(toBack) < Math.abs(d)
  ) {
    return cur - Math.sign(d) * maxStep;
  }
  return cur + Math.sign(d) * maxStep;
}

function updateMotion(state, dt) {
  const m = state.motion;
  if (!m || m.done) return;
  const p = state.byId[m.id];
  if (m.settle) {
    let left = false;
    for (let i = 0; i < state.defense.length; i++) {
      const d = state.defense[i];
      const t = m.settle[i];
      const dx = t.x - d.x;
      const dy = t.y - d.y;
      const dist = hypot(dx, dy);
      const stepCap = Math.min(MOTION_SETTLE_STEP, d.attrs.speed * dt);
      if (dist > stepCap) {
        const s = stepCap / dist;
        d.x += dx * s;
        d.y += dy * s;
        left = true;
      } else {
        d.x = t.x;
        d.y = t.y;
      }
      d.vx = 0;
      d.vy = 0;
      d.facing = rotatePresnapFront(d.facing, -Math.PI / 2, -Math.PI / 2, 11.0 * dt);
    }
    if (!left) finishMotion(state);
    return;
  }
  if (m.clear) liftClear(p, m);
  const wp = m.path[m.idx];
  const last = m.idx === m.path.length - 1;
  const stopHere = last || (m.type === "return" && m.idx === 0);
  let stopDist = hypot(wp.x - p.x, wp.y - p.y);
  if (!stopHere) {
    for (let i = m.idx; i < m.path.length - 1; i++) {
      stopDist += hypot(m.path[i + 1].x - m.path[i].x, m.path[i + 1].y - m.path[i].y);
    }
  }
  const brakeScale = m.type === "shift" ? 0.42 : 0.72;
  const planDecel = p.attrs.decel * brakeScale;
  const vNow = speedOf(p);
  const brakeDist = (vNow * vNow) / (2 * planDecel) + 0.25;
  const maxFrac = m.type === "across" ? 0.85 : 1;
  let speedFrac = maxFrac;
  if (!stopHere && stopDist < brakeDist + 0.4) {
    const wantV = Math.sqrt(2 * planDecel * Math.max(0, stopDist - 0.05));
    speedFrac = clamp(wantV / Math.max(p.attrs.speed, 1e-6), 0, maxFrac);
  }
  steer(p, wp.x, wp.y, dt, { speedFrac, arrive: stopHere, brakeScale });
  const startNearBall = Math.abs(m.from.x - state.ballX) < 1.0;
  const crossed = !startNearBall && (p.x - state.ballX) * m.dir >= 0;
  if ((m.type === "shift" || m.type === "across" || m.type === "orbit") && !m.realignStarted && (Math.abs(p.x - m.from.x) >= 1.5 || crossed || last)) {
    startMotionRealign(state);
  }
  if (m.followerId) {
    const f = state.byId[m.followerId];
    const returning = m.type === "return" && m.idx >= 1;
    if (m.followY === undefined) m.followY = m.type === "orbit" ? Math.max(f.y, state.los + 1.5) : f.y;
    const retSpot = returning ? tellSpot(state, f, state.tell || 0) : null;
    if (returning && m.returnPlan === undefined) {
      const tell = state.tell || 0;
      const blockedRet = state.defense.some((o) => {
        if (o.id === f.id) return false;
        if (pointSegment(o, f, retSpot).d < MIN_DEFENDER_GAP + 0.32) return true;
        if (state.disguised && tell < 0.99) {
          const of = tellSpot(state, o, Math.min(1, tell + 0.35));
          if (pointSegment(of, f, retSpot).d < MIN_DEFENDER_GAP + 0.20) return true;
        }
        return false;
      });
      m.returnPlan = blockedRet ? planFollowerLane(state, f, m, null, retSpot) : null;
    }
    const finalLegKnown = !returning && m.realignStarted && m.idx >= m.path.length - 1 && m.type !== "return";
    const postSpot = !returning && m.realignStarted && m.type !== "return" ? tellSpot(state, f, state.tell || 0) : null;
    if (m.type === "orbit" && m.realignStarted && m.idx >= 2 && !m.orbitReplanned) {
      const anyOtherRealigning = !!(state.realign && [...state.realign.byId.values()].some((r) => r.id !== f.id && !r.done));
      if (!anyOtherRealigning && m.lanePlan) {
        m.orbitReplanned = true;
        const tell = state.tell || 0;
        const retObs = [];
        for (const d of state.defense) {
          if (d.id === f.id) continue;
          const g = tellSpot(state, d, tell);
          retObs.push({ id: d.id, pos: d.pos, x: g.x, y: g.y });
          if (state.disguised && tell < 0.99) {
            const gFuture = tellSpot(state, d, Math.min(1, tell + 0.35));
            if (hypot(gFuture.x - g.x, gFuture.y - g.y) > 0.12) {
              retObs.push({ id: d.id, pos: d.pos, x: gFuture.x, y: gFuture.y });
            }
          }
          if (hypot(g.x - d.x, g.y - d.y) > 0.25 && Math.abs(d.x - f.x) < 2.5) {
            retObs.push({ id: d.id, pos: d.pos, x: d.x, y: d.y });
          }
        }
        const fresh = planFollowerLane(state, f, m, retObs, postSpot);
        if (fresh && Math.abs(sampleFollowerLane(fresh, f.x) - f.y) < 0.95) {
          const loX = Math.min(f.x, postSpot.x);
          const hiX = Math.max(f.x, postSpot.x);
          let oldPeak = 0;
          let newPeak = 0;
          for (let x = loX; x <= hiX; x += 0.5) {
            oldPeak = Math.max(oldPeak, sampleFollowerLane(m.lanePlan, x));
            newPeak = Math.max(newPeak, sampleFollowerLane(fresh, x));
          }
          if (newPeak < oldPeak - 0.35) m.lanePlan = fresh;
        }
      }
    }
    const finalSpot = finalLegKnown ? postSpot : null;
    const desiredY = returning ? retSpot.y : finalSpot ? finalSpot.y : m.followY;
    let tx;
    if (returning) {
      tx = retSpot.x;
    } else {
      const wpX = m.path[Math.min(m.idx, m.path.length - 1)].x;
      const leadPx = clamp(p.x + (p.vx || 0) * 0.18, Math.min(p.x, wpX), Math.max(p.x, wpX));
      tx = leadPx + (leadPx < state.ballX ? 0.8 : -0.8);
      if (finalSpot) {
        if (Math.abs(p.x - wpX) < 2.0) {
          tx = finalSpot.x;
        } else {
          tx = clamp(tx, Math.min(f.x, finalSpot.x), Math.max(f.x, finalSpot.x));
        }
      } else if (postSpot && m.idx >= m.path.length - 2 && Math.abs(p.x - m.path[m.path.length - 1].x) < 2.2) {
        tx = clamp(tx, Math.min(f.x, postSpot.x), Math.max(f.x, postSpot.x));
      } else if (m.idx >= m.path.length - 1 && m.type !== "return") {
        const destX = clamp(wpX + (wpX < state.ballX ? 0.8 : -0.8), 1.3, FIELD_WIDTH - 1.3);
        if ((p.x - wpX) * (f.x - destX) < 0) tx = destX;
      }
    }
    const activePlan = returning ? m.returnPlan : m.lanePlan;
    const spot = motionFollowSpot(state, f, tx, desiredY, m.laneY ?? desiredY, activePlan);
    m.laneY = spot.y;
    const detouring = Math.abs(spot.y - desiredY) > 0.25 || Math.abs(f.y - desiredY) > 0.25;
    const lagging = Math.abs(spot.x - f.x) > 0.75;
    const baseFrac = m.type === "jet" ? 1 : returning && hypot(retSpot.x - f.x, retSpot.y - f.y) > 0.5 ? 1 : lagging || detouring ? 1.0 : 0.94;
    if (activePlan) {
      const dxFull = spot.x - f.x;
      const distX = Math.abs(dxFull);
      const nearFinish = (returning || m.idx >= m.path.length - 1) && distX < 2.6;
      const dropTargetX = finalSpot ? finalSpot.x : spot.x;
      const canDropToGoal = !postSpot || Math.abs(spot.x - postSpot.x) < 1.2 || returning;
      const directDropClear =
        canDropToGoal &&
        (distX < 1.3 || nearFinish) &&
        Math.abs(f.y - desiredY) > 0.15 &&
        !state.defense.some((o) => o.id !== f.id && pointSegment(o, f, { x: dropTargetX, y: desiredY }).d < MIN_DEFENDER_GAP - 0.01);
      if (directDropClear) {
        steer(f, spot.x, desiredY, dt, { speedFrac: baseFrac, arrive: distX < 1.6 && Math.abs(desiredY - f.y) < 1.4 });
      } else {
        const yGoal = sampleFollowerLane(activePlan, spot.x);
        const step = Math.min(distX, 1.05);
        const cx = distX > 1e-4 ? Math.sign(dxFull) * step : 0;
        const probeX = clamp(f.x + cx, 1.3, FIELD_WIDTH - 1.3);
        let yProbe = sampleFollowerLane(activePlan, probeX);
        const progX = m.lastFx !== undefined ? (f.x - m.lastFx) * Math.sign(dxFull) : 1;
        m.lastFx = f.x;
        if (distX > 1.0 && progX < 1.6 * dt) m.followStuck = (m.followStuck || 0) + dt;
        else m.followStuck = 0;
        let liveBlocked = false;
        let chestBlocked = false;
        // Guard against a teammate who stepped into the planned lane on a tell
        // tick after planFollowerLane ran: steer cleanly over him instead of
        // pressing horizontally into his chest (only when activePlan isn't
        // already routing cleanly underneath him).
        for (const o of state.defense) {
          if (o.id === f.id) continue;
          const ahead = (o.x - f.x) * Math.sign(dxFull);
          if (ahead > 0.10 && ahead < 3.2 && Math.abs(o.y - f.y) < 1.05 && yProbe >= o.y - 0.35 && pointSegment(o, f, { x: probeX, y: yProbe }).d < MIN_DEFENDER_GAP - 0.02) {
            yProbe = Math.max(yProbe, o.y + MIN_DEFENDER_GAP + 0.18);
            liveBlocked = true;
            if (
              (ahead < 1.32 && Math.abs(o.y - f.y) < 0.70 && hypot(o.x - f.x, o.y - f.y) < MIN_DEFENDER_GAP + 0.12) ||
              (m.followStuck >= 0.08 && ahead < 1.65 && hypot(o.x - f.x, o.y - f.y) < MIN_DEFENDER_GAP + 0.35)
            ) {
              chestBlocked = true;
            }
          }
        }
        const stepX = chestBlocked ? Math.sign(dxFull) * Math.min(Math.abs(cx), 0.35) : cx;
        const cy = yProbe - f.y;
        const rawScale = Math.abs(stepX) > 0.15 ? distX / Math.abs(stepX) : 1;
        const scale = liveBlocked || cy > 0.25 ? 1 : rawScale;
        const targetX = f.x + stepX * scale;
        const minY = Math.min(f.y, yProbe, yGoal);
        const maxY = Math.max(f.y, yProbe, yGoal);
        const targetY = clamp(f.y + cy * scale, minY, maxY);
        const sec = Math.abs(stepX) > 0.15 ? Math.min(1.24, hypot(stepX, cy) / Math.abs(stepX)) : 1;
        const speedFrac = Math.min(1.0, baseFrac * sec);
        steer(f, targetX, targetY, dt, { speedFrac, arrive: !liveBlocked && distX < 1.6 && Math.abs(targetY - f.y) < 1.0 });
        const yErr = yProbe - f.y;
        const yNext = sampleFollowerLane(activePlan, clamp(probeX + Math.sign(dxFull) * 0.8, 1.3, FIELD_WIDTH - 1.3));
        if (!liveBlocked && f.vy > 0 && yErr >= 0 && yErr < 0.35 && yNext <= yProbe + 0.05) {
          const capVy = yErr * 5.0;
          if (f.vy > capVy) f.vy = capVy;
        }
      }
    } else {
      steer(f, spot.x, spot.y, dt, { speedFrac: baseFrac, arrive: returning });
      const yErr = spot.y - f.y;
      if (Math.abs(yErr) < 1.5) {
        const capVy = clamp(yErr * 4.5, -f.attrs.speed * 0.6, f.attrs.speed * 0.6);
        if (Math.abs(f.vy) > Math.abs(capVy) && f.vy * yErr >= 0) f.vy = capVy;
      }
    }
  }
  const dist = hypot(p.x - wp.x, p.y - wp.y);
  if (!last) {
    const passR = m.type === "orbit" ? 1.35 : m.type === "shift" ? 0.35 : 0.8;
    let advance = dist < passR;
    if (!advance && dist < 2.4 && !(m.type === "return" && m.idx === 0)) {
      const prev = m.idx > 0 ? m.path[m.idx - 1] : m.from;
      const next = m.path[m.idx + 1];
      const inX = wp.x - prev.x;
      const inY = wp.y - prev.y;
      const outX = next.x - wp.x;
      const outY = next.y - wp.y;
      const inL = hypot(inX, inY);
      const outL = hypot(outX, outY);
      if (inL > 1e-4 && outL > 1e-4 && inX * outX + inY * outY > -0.2 * inL * outL) {
        if ((p.x - wp.x) * inX + (p.y - wp.y) * inY >= 0) advance = true;
      }
    }
    if (advance) m.idx += 1;
  }
  if (last && dist < 0.3 && speedOf(p) < 0.6) {
    if (m.followerId) {
      const liveItems = postMotionTargets(state, m);
      let maxMove = 0;
      for (let i = 0; i < state.defense.length; i++) {
        const d = state.defense[i];
        maxMove = Math.max(maxMove, hypot(liveItems[i].x - d.x, liveItems[i].y - d.y));
      }
      if (maxMove > 0.06) {
        p.vx = 0;
        p.vy = 0;
        p.facing = Math.PI / 2;
        p.status = "set";
        p.home = { x: p.x, y: p.y };
        const f = state.byId[m.followerId];
        if (f) {
          f.vx = 0;
          f.vy = 0;
        }
        m.settle = liveItems.map((it) => ({ x: it.x, y: it.y }));
        updateMotion(state, dt);
        return;
      }
    }
    finishMotion(state);
  }
}

function finishMotion(state) {
  const m = state.motion;
  const p = state.byId[m.id];
  m.settle = null;
  m.done = true;
  m.doneT = state.t;
  p.vx = 0;
  p.vy = 0;
  p.facing = Math.PI / 2;
  p.status = "set";
  p.home = { x: p.x, y: p.y };
  const f = m.followerId ? state.byId[m.followerId] : null;
  const fLiveSpd = f ? hypot(f.vx || 0, f.vy || 0) : 0;
  if (!m.realignStarted) startMotionRealign(state);
  if (m.followerId) {
    const liveItems = postMotionTargets(state, m);
    for (let i = 0; i < state.defense.length; i++) {
      const d = state.defense[i];
      if (hypot(liveItems[i].x - d.x, liveItems[i].y - d.y) <= 0.08) {
        d.x = liveItems[i].x;
        d.y = liveItems[i].y;
      }
      if (m.read === "man" && d.id === m.followerId && m.type !== "return" && Math.abs(p.x - state.ballX) > 3.0) {
        const fx = clamp(p.x + (p.x < state.ballX ? 0.8 : -0.8), 1.3, FIELD_WIDTH - 1.3);
        const fy = m.followY ?? d.y;
        d.show = { x: fx, y: fy };
        d.truePre = { x: fx, y: fy };
      }
    }
    const showItems = state.defense.map((d) => ({ id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: d.show.x, y: d.show.y }));
    const trueItems = state.defense.map((d) => ({ id: d.id, role: d.role, pos: d.pos, assign: d.ai.assign, x: d.truePre.x, y: d.truePre.y }));
    separateDefenders(showItems, { ballX: state.ballX, los: state.los });
    separateDefenders(trueItems, { ballX: state.ballX, los: state.los });
    for (let i = 0; i < state.defense.length; i++) {
      state.defense[i].show = { x: showItems[i].x, y: showItems[i].y };
      state.defense[i].truePre = { x: trueItems[i].x, y: trueItems[i].y };
    }
    if (state.disguised) separateTellPaths(state.defense, { ballX: state.ballX, los: state.los, fake: !!COVERAGES[state.coverageKey].fake });
  }
  // Wake every defender (follower AND non-followers whose goals shifted when
  // the follower finished) who still sits off his separated post-motion
  // landmark, or a follower still coasting above SWAY.still[0], so nobody
  // ever parks short or snaps idle sway on arrival.
  const tell = state.tell || 0;
  const goals = computeRealignGoals(state, tell, null);
  const wake = [];
  for (const d of state.defense) {
    const g = goals.get(d.id) || tellSpot(state, d, tell);
    const dist = hypot(g.x - d.x, g.y - d.y);
    const reExisting = state.realign && state.realign.active ? state.realign.byId.get(d.id) : null;
    const isFollower = !!(f && d.id === f.id);
    if (reExisting && !reExisting.done) {
      reExisting.speed = Math.max(reExisting.speed, clamp(dist / 0.25, 5.8, Math.min(8.8, d.attrs.speed * 0.98)));
      continue;
    }
    if (dist > 0.015 || (isFollower && (fLiveSpd > 0.48 || Math.abs(angleDiff(d.facing, -Math.PI / 2)) > 0.18))) {
      wake.push({ d, g, dist, isFollower });
    }
  }
  if (wake.length) {
    const info = state.defense.map((o) => ({
      d: o,
      id: o.id,
      start: { x: o.x, y: o.y },
      goal: goals.get(o.id) || tellSpot(state, o, tell),
    }));
    if (!state.realign || !state.realign.active) {
      const byId = new Map();
      for (const d of state.defense) {
        byId.set(d.id, { id: d.id, wps: [], idx: 0, speed: 4.2, curSpd: 0, done: true });
      }
      state.realign = { active: true, byId, goalTell: tell, goals };
    } else {
      state.realign.goals = goals;
      state.realign.goalTell = tell;
    }
    for (const { d, g, dist, isFollower } of wake) {
      const blocked = dist > 0.6 && state.defense.some((o) => o.id !== d.id && pointSegment(o, d, g).d < MIN_DEFENDER_GAP - 0.02);
      let wps = [];
      let pathLen = dist;
      if (blocked) {
        const detour = planClearDetour(state, { id: d.id, start: { x: d.x, y: d.y }, goal: g }, info, [], tell);
        wps = detour.wps;
        pathLen = detour.len;
      }
      const spd = clamp(pathLen / 0.16, 6.0, Math.min(8.8, d.attrs.speed * 0.98));
      const curSpd = isFollower ? fLiveSpd : hypot(d.vx || 0, d.vy || 0);
      state.realign.byId.set(d.id, { id: d.id, wps, idx: 0, speed: spd, curSpd, done: false });
    }
  } else {
    if (f && !(state.realign && state.realign.active && !(state.realign.byId.get(f.id)?.done ?? true))) {
      f.vx = 0;
      f.vy = 0;
      f.facing = -Math.PI / 2;
    }
    if (state.realign && state.realign.active) {
      state.realign.goals = goals;
      state.realign.goalTell = tell;
    }
  }
  applyConcept(state, state.concept);
  keepLineCalls(state);
  predictProtection(state);
  // The bark names the motion, not the answer: who travels with him is for
  // the player to see.
  log(state, "motion", m.type === "shift" ? "Shift!" : `${p.label} in motion.`);
}

function setEyes(state, cmd) {
  let x = cmd.x;
  let y = cmd.y;
  let id = null;
  if (cmd.id) {
    const p = state.byId[cmd.id];
    if (p) {
      x = p.x;
      y = p.y;
      id = p.id;
    }
  } else {
    let best = 2.8;
    for (const r of state.receivers.length ? state.receivers : state.offense.filter((o) => o.readNum)) {
      const d = hypot(r.x - x, r.y - y);
      if (d < best) {
        best = d;
        id = r.id;
      }
    }
  }
  const prev = state.qbEyes;
  const same = prev && prev.id && prev.id === id;
  if (prev && !same && prev.id && prev.stare >= 0.3) state.lastLook = { id: prev.id, t: state.t, stare: prev.stare };
  state.qbEyes = { x, y, id, follow: !!cmd.id, stare: same ? prev.stare : 0, since: same ? prev.since : state.t, angle: prev ? prev.angle : Math.PI / 2 };
}

// ---------------------------------------------------------------- the snap

// How far the defense has drifted from its shown look to its real one with
// `clock` left: disguised defenders start leaking their real spots with 20
// seconds left and are fully there by 4.
function tellAt(state, clock) {
  const clockTell = clamp((20 - clock) / 16, 0, 1);
  const flinch = state.revealUntil && state.t < state.revealUntil ? 0.85 : 0;
  return clamp(Math.max(clockTell * state.knobs.tellAmount, state.revealed || 0, flinch), 0, 1);
}
// Where the tell puts him.
function tellSpot(state, d, tell) {
  const blitzer = d.ai.assign.t === "rush" && d.pos !== "DL" && d.pos !== "EDGE";
  let k = tell;
  if (blitzer) k = Math.min(1, tell * 1.25);
  if (COVERAGES[state.coverageKey].fake && !blitzer && d.y - state.los < 3) k = 0; // a sim pressure keeps showing six
  return { x: lerp(d.show.x, d.truePre.x, k), y: lerp(d.show.y, d.truePre.y, k) };
}
// The tell moves on a lattice: a defender at the line holds his spot between
// ticks of SNAP_TICK on the play clock and takes his next spot at each one
// (the tell's drift, or the end of a realignment to a shift). At whatever
// moment the ball is snapped he is standing on one of a few states, each of
// which the answer key plays (oracle.js tellMoments), so no moment between
// them plays differently. (The pictures draw the step.)
const SNAP_TICK = 0.5;
// The longest step he takes in a tick (yards: a walk).
const TELL_STEP_MAX = 1.2;
const tickOf = (clock) => Math.ceil(clock / SNAP_TICK - 1e-9);

// The answer key for the snap as it was taken: snapped in jet motion, the key
// studied at that moment (oracle.js inMotion), with the key for a snap once
// he is set kept as `state.setKey` (the card says what waiting was worth). A
// key that lands after the snap goes through here too.
export function keyAtSnap(state, key) {
  if (!(state.snapInMotion && key && key.inMotion)) return key;
  state.setKey = key;
  return key.inMotion;
}

// At the snap everyone takes his measured body (players.js), except on the
// plays still built on the earlier legs and clock (play-clock.js).
function takeBodies(state) {
  if (!onNewClock(state.dropKey, state.playDef || CONCEPTS[state.concept])) {
    state.physics = 1;
    keepLegs(state.qb);
    return;
  }
  state.physics = 2;
  for (const p of state.offense) takeBody(p);
  for (const p of state.defense) takeBody(p);
  varyDrop(state);
  startContact(state);
  startSolid(state);
}

function planBodies(state) {
  planDrop(state);
  const pressed = new Set(state.defense.filter((d) => d.ai.assign.press).map((d) => d.ai.assign.targetId));
  for (const r of state.receivers) {
    if (r.status === "blocking" || !runsRoute(r.route)) continue;
    const covert = !!r.busted || r.route.key !== r.routeKey || !!r.route.vsMan;
    if (state.playAction && holdFakeRoute(state, r, { sits: zoneFor(state, r), edge: sidelineEdge(state), covert, pressed: pressed.has(r.id) })) continue;
    planRpoRoute(state, r, { sits: zoneFor(state, r), edge: sidelineEdge(state), covert, pressed: pressed.has(r.id) });
  }
  if (!state.playAction) spaceRoutes(state);
  for (const d of state.defense) startCover(state, d);
  planMesh(state, runCall(state).side || 1);
  if (state.playAction) planPlayAction(state, state.solid ? fakeLanes(state) : null);
}

function snap(state) {
  state.phase = "live";
  state.snapClock = state.playClock;
  state.t = 0;
  state.realign = null;
  takeBodies(state);
  for (const p of state.offense) p.trail = [];
  for (const p of state.defense) p.trail = [];
  const call = COVERAGES[state.coverageKey];
  // Receivers and routes
  state.receivers = [];
  const strongMan = new Set(state.defense.filter((d) => d.ai.assign.t === "man").map((d) => d.ai.assign.targetId));
  // Snapped during jet motion: he keeps his speed and runs to the flat.
  const jet = state.motion && !state.motion.done && state.motion.type === "jet" ? state.motion : null;
  state.snapInMotion = !!jet;
  const option = screenOption(state, state.playDef || CONCEPTS[state.concept]);
  state.analysis = keyAtSnap(state, state.analysis);
  if (state.motion && !state.motion.done) {
    state.motion.done = true;
    state.byId[state.motion.id].status = "set";
  }
  for (const p of state.offense) {
    if (p.pos === "OL" || p.pos === "QB") continue;
    // Backs lined up behind the ball take their side from the formation.
    let side = Math.abs(p.x - state.ballX) < 0.6 && p.alignSide ? Math.sign(p.alignSide) : p.x < state.ballX ? -1 : 1;
    let key = p.routeKey || "checkdown";
    if (jet && p.id === jet.id) {
      key = "flat";
      side = jet.from.x < state.ballX ? 1 : -1; // keep running the way he was going
      p.jetSnap = true;
    }
    if (key === "stick" && strongMan.has(p.id) && state.rng.chance(0.8)) key = ROUTES.stick.vsMan;
    // Jet sweep action one way, the screen back the other, behind the
    // defenders who ran with the jet.
    if (key === "screen" && state.motionType === "jet" && state.motion) side = -state.motion.dir;
    const mod = p.routeMod || null;
    if (mod && !p.jetSnap && !(key === "screen" && state.motionType === "jet" && state.motion) && (mod.side === -1 || mod.side === 1)) side = mod.side;
    let routeMod = p.jetSnap ? { ...(mod || {}), jet: true } : mod;
    if (wantsClockStop(state)) routeMod = { ...(routeMod || {}), stopClock: true };
    if (screenRulesOn(state) && (state.playDef || CONCEPTS[state.concept] || {}).family === "screen" && (isScreenRoute(key) || (calledScreenMan(key) && state.reads[0] && state.reads[0].id === p.id))) routeMod = { ...(routeMod || {}), legal: true };
    if (option && (option.men.includes(p.id) || option.spare.includes(p.id)) && !p.jetSnap) routeMod = { ...(routeMod || {}), legal: true };
    p.route = routeMod ? buildRoutePath(key, side, p.x, state.los, routeMod) : buildRoutePath(key, side, p.x, state.los);
    p.route.idx = 0;
    p.route.side = side;
    p.status = p.route.block ? "blocking" : "route";
    p.releaseDelay = 0;
    // A crosser lines up outside the box and runs to the other side of the
    // ball. (A jet man's flat and a back's route are not crossers.)
    const end = p.route.pts[p.route.pts.length - 1];
    p.crosser = !p.jetSnap && !!end && Math.abs(p.x - state.ballX) >= 3 && Math.sign(end.x - state.ballX) === -Math.sign(p.x - state.ballX);
    p.contact = null;
    p.held = 1;
    p.cutBy = null;
    if (p.route.check) p.status = "check";
    state.receivers.push(p);
  }
  // Press: a jam at the line costs the receiver a beat.
  for (const d of state.defense) {
    const a = d.ai.assign;
    if (a.t === "man" && state.press && (d.role === "LCB" || d.role === "RCB")) {
      const r = state.byId[a.targetId];
      if (r && hypot(r.x - d.x, r.y - d.y) < 2.2) {
        r.releaseDelay = clamp(state.rng.gauss(0.22, 0.12), 0, 0.5);
        a.press = true;
      }
    }
  }
  // Defenders: disguised players rotate to their true landmarks after the snap.
  const disguiseTime = clamp(state.knobs.rotateTime + state.rng.gauss(0, 0.06), 0.2, 0.7);
  state.confirmT = state.disguised ? disguiseTime + 0.1 : 0.25;
  state.rushers = [];
  // Play-action: how much of the fake this defense buys (defense.js `fakeRead`).
  const fake = state.drop.fake ? fakeRead(state.runCred) : null;
  state.fake = fake;
  for (const d of state.defense) {
    if (hypot(d.vx, d.vy) < 1.0) d.facing = -Math.PI / 2;
    const a = d.ai.assign;
    if (a.t === "rush") state.rushers.push(d);
    const moved = hypot(d.x - d.truePre.x, d.y - d.truePre.y);
    d.ai.rotateDelay = moved > 2.5 ? disguiseTime : 0;
    d.ai.paBite = 0;
    d.ai.addOnAt = 0;
    d.ai.cut = null;
    d.ai.runFit = null;
    d.ai.held = null;
    if (!fake) continue;
    // Run action (a flea flicker's handoff and pitch back) moves the defense
    // further than a play fake, as far as it expects run (`k`, the game's run
    // read): with none, nobody moves. A safety with a run fit (a quarters
    // inside safety, or one down in the box) comes downhill, on a flea
    // flicker for a share of the drop and on any convincing fake for part of
    // it; on a flea flicker the middle-of-the-field safety and the deep
    // corners hold their spots for the length of the fake (all of it at a
    // full bite) instead of getting on top.
    const k = fake.linebacker;
    const activePlay = state.playDef || CONCEPTS[state.concept];
    const runAction = !!(activePlay && activePlay.runAction);
    const zone = a.t === "zone" ? state.zones[a.zone] : null;
    const safety = d.role === "FS" || d.role === "SS";
    const quarters = /^quarter[SW]I$/.test(a.zone);
    const middle = zone && zone.kind === "deep" && zone.x0 > 5 && zone.x1 < FIELD_WIDTH - 5;
    const rest = Math.max(0, state.drop.setTime - state.drop.fake);
    if (safety && zone && (quarters || middle || zone.kind !== "deep") && k > 0 && (runAction || (quarters && k > FAKE_CONVINCES))) {
      // Downhill to his run fit: a quarters safety to 7 yards, the middle
      // safety to 12 (he still has the deep middle), one down in the box to 4.
      const y = quarters ? RUN_FIT_QUARTERS : middle ? RUN_FIT_MIDDLE : RUN_FIT_BOX;
      d.ai.runFit = { until: state.drop.fake * k + (runAction ? rest * k * (middle ? (COVERAGES[state.coverageKey].family === "C1" ? RUN_FIT_DRAW_FREE : RUN_FIT_DRAW_MIDDLE) : RUN_FIT_DRAW) : 0), y: state.los + y, k };
      continue;
    }
    if (runAction && zone && zone.kind === "deep" && k > 0) {
      // A deep corner plays the receiver: he bites least.
      d.ai.held = { until: state.drop.fake * k * (zone.quarter ? CORNER_BITE_QUARTERS : CORNER_BITE) };
      continue;
    }
    if (d.pos !== "LB") continue;
    // Linebackers step up into their run fits, as far as they buy the fake.
    d.ai.paBite = Math.min(1, fake.linebacker * (state.book && state.book.mods.paBlindSec ? 1.3 : 1) * (runAction ? 1.3 : 1));
    d.ai.biteY = state.los + 2.2 - d.ai.paBite;
    d.ai.biteHold = runAction ? RUN_ACTION_BITE : 0.15;
    d.ai.addOnAt = state.drop.fake + d.ai.biteHold + fake.addOnDelay;
  }
  state.blockers = protectionBlockers(state);
  for (const b of state.blockers) b.home = { x: b.x, y: b.y };
  const activePlay = state.playDef || CONCEPTS[state.concept];
  const bootSign = activePlay && activePlay.bootSide ? activePlay.bootSide * state.dir : 0;
  state.bootSide = bootSign;
  if (state.drop.boot || state.drop.fake) state.stunt = null; // the line is selling run
  state.counted = countedDefenders(state);
  initRush(state, state.rng);
  if (state.counted) {
    state.protectionReview = reviewProtection({ blockers: state.blockers, rushers: state.rushers, down: state.defense.filter(onTheLine).map((d) => d.id), ballX: state.ballX, mikeId: state.mikeId, slide: state.slide, center: state.centerCalls });
  }
  // The back: check-release if nobody is his.
  for (const b of state.blockers) {
    if (b.pos === "OL") continue;
    if (b.routeKey === "checkdown" && !b.block?.rusherId) b.block = null;
    else b.status = "blocking";
  }
  state.blockers = state.blockers.filter((b) => b.pos === "OL" || b.block);
  setupScreen(state);
  if (option && !state.screen) setupOptionScreen(state, option);
  // Drop and rhythm beats
  const drop = state.drop;
  state.qbStart = { x: state.qb.x, y: state.qb.y };
  state.dropTarget = { x: state.ballX + state.bootSide * 7, y: state.los - drop.setDepth };
  state.beats = [drop.setTime];
  for (let i = 1; i <= drop.hitches; i++) state.beats.push(drop.setTime + i * drop.beat);
  state.lastBeat = state.beats[state.beats.length - 1];
  if (state.physics === 2) planBeats(state);
  state.qbSet = false;
  state.platform = "dropping";
  state.qb.faceTarget = null;
  if (snapKnown(state)) return;
  if (state.physics === 2) planBodies(state);
  if (state.physics === 2) avoidPocket(state);
  if (!state.qbEyes) setEyes(state, { id: state.reads[0]?.id });
  state.box = boxCount(state);
  if (drop.rpo) setupRpo(state);
  if (drop.option) setupOption(state);
  planRpo(state);
  log(state, "snap", "Hut!");
  state.hotFree = state.protection.free.length > 0;
  state.coverageName = call.name;
  if (state.physics === 2 && drop.run) planRun(state);
}

// Defenders in the box (between the tight ends, inside 7 yards) versus the
// men who can block them on a run.
export function boxCount(state) {
  const inBox = state.defense.filter((d) => Math.abs(narrow(d.x, state.ballX) - state.ballX) <= 5.8 && d.y - state.los < 7).length;
  const blockers = state.offense.filter((p) => p.pos === "OL" || ((p.pos === "TE" || p.pos === "FB") && Math.abs(p.x - state.ballX) < 5)).length;
  return { inBox, blockers };
}

// RPO: one defender is in conflict between the run and the throw behind him.
// The shovel option reads the end on the side the tight end crosses to. He
// is left unblocked: he chases the back (flip it) or sits (give it).
function setupShovelRead(state) {
  // It's a run up front: the line fires out, and the tackles are fought at the line.
  state.runBlocking = true;
  const te = state.byRole.f3;
  const to = te ? -Math.sign(te.x - state.ballX) || 1 : 1;
  const end = state.defense.find((d) => (d.pos === "EDGE" || d.role === "LE" || d.role === "RE") && Math.sign(d.x - state.ballX) === to);
  if (!end) return;
  state.conflictId = end.id;
  end.ai.rpoBite = state.rng.chance(0.25 + 0.55 * state.runCred) ? 1 : 0;
  state.rpoBite = !!end.ai.rpoBite;
  if (end.rush && end.rush.blockerId) {
    const b = state.byId[end.rush.blockerId];
    if (b) b.block = { rusherId: null, help: true };
    end.rush.blockerId = null;
    end.rush.phase = "free";
  }
}

function setupRpo(state) {
  if (state.drop.run) {
    // A called run: the line run-blocks and nobody goes out for a pass.
    state.runBlocking = true;
    state.noPass = true;
  }
  if (state.drop.shovel) return setupShovelRead(state);
  const f = state.byRole.f2 || state.byRole.f1;
  const apex = (state.ballX + f.x) / 2;
  const cands = state.defense.filter((d) => (d.pos === "LB" || d.role === "NB" || d.role === "SS") && d.y - state.los < 9);
  cands.sort((a, b) => Math.abs(a.x - apex) - Math.abs(b.x - apex));
  const c = rpoReader(state, cands);
  if (!c) return;
  state.conflictId = c.id;
  const zone = c.ai.assign.t !== "man";
  c.ai.rpoBite = zone && state.rng.chance(0.25 + 0.55 * state.runCred) ? 1 : 0;
  state.rpoBite = !!c.ai.rpoBite;
}

// Zone read: the end on the back's side is left unblocked and read. The line
// run-blocks, so nobody else gets home quickly.
function setupOption(state) {
  const rb = state.byRole.rb;
  const side = rb ? (rb.x < state.ballX ? -1 : 1) : 1;
  const end = state.defense.find((d) => d.pos === "EDGE" && Math.sign(d.x - state.ballX) === side);
  if (!end) return;
  state.readSide = side;
  state.conflictId = end.id;
  state.endCrash = state.rng.chance(0.5);
  state.rushers = state.rushers.filter((r) => r.id !== end.id);
  for (const b of state.blockers) if (b.block && b.block.rusherId === end.id) b.block = { rusherId: null, help: true };
  end.rush = null;
  end.ai.optionRead = state.endCrash ? "crash" : "sit";
  for (const r of state.rushers) if (r.rush) r.rush.winT = Infinity;
  state.runBlocking = true;
  state.noPass = true;
  if (state.endCrash && state.rng.chance(0.5)) {
    // Scrape exchange: a linebacker replaces the crashing end on the edge.
    const lb = state.defense.filter((d) => d.pos === "LB").sort((a, b) => Math.abs(a.x - (state.ballX + side * 3)) - Math.abs(b.x - (state.ballX + side * 3)))[0];
    if (lb) {
      lb.ai.scrape = { x: state.ballX + side * 6, y: state.los + 0.8 };
      state.scrapeId = lb.id;
    }
  }
}

function keepIt(state, dirX) {
  if (state.qbPulled || state.ball.state !== "held") return;
  state.qbPulled = true;
  state.optionKeep = true;
  state.scramble = { t0: state.t, dir: Math.sign(dirX || state.readSide || 1) };
  state.qbSet = true;
  state.qbRunner = true;
  state.outsidePocket = true;
  oldLegs(state.qb).accel = 10.5; // already moving downhill out of the mesh
  if (state.rpoRun) rpoDone(state, false);
  else if (state.mesh) meshDone(state, false);
  log(state, "scramble", "Pulled it! QB keep.");
}

// A called run: the back comes downhill to the quarterback and takes the ball
// at the mesh, beside him on the run's side, not where he stood at the snap.
const MESH_REACH = 0.9; // yards from the mesh point when he takes it
const MESH_WAIT = 0.8; // seconds past the drop's mesh the handoff waits for him at most
function takingHandoff(state, p) {
  return !!(state.drop.run && p.routeKey === "mesh" && state.phase === "live" && state.ball.state === "held");
}
function meshPoint(state) {
  if (state.mesh && state.mesh.kind === "handoff") return { x: state.mesh.x, y: state.mesh.y };
  const side = runCall(state).side || 1;
  return { x: state.qb.x + side * 0.7, y: state.qb.y - 0.2 };
}
// Still on his way: the handoff waits for him.
function backToMesh(state) {
  const rb = state.byRole.rb;
  if (!state.drop.run || !rb || !takingHandoff(state, rb) || state.t >= state.drop.mesh + MESH_WAIT) return false;
  if (state.mesh && state.mesh.path) return false;
  const m = meshPoint(state);
  return hypot(rb.x - m.x, rb.y - m.y) > MESH_REACH;
}

function handOff(state) {
  if (state.ball.state !== "held") return;
  if (state.runFit && state.t < state.mesh.at - 0.01) return; // an early give waits for the mesh
  if (state.rpoRun && !rpoGives(state, keepIt)) return;
  // What the run gains is the run game's (run-game.js): the box by side,
  // the run, the defense's run read and call, the back, down and distance.
  // setup.runType and setup.runSide name the run; setup.runKey (0 by
  // default) is what a defense that has seen it takes back.
  const outlook = state.rpoRun ? rpoOutlook(state) : runOutlook(state, { runKey: state.setup.runKey });
  // A snap replayed with another throwSeed rolls the run again.
  if (state.setup.throwSeed !== undefined) state.rng = createRng(`${state.setup.seed}:run:${state.setup.throwSeed}`);
  const roll = rollRun(state.rng, outlook, state.los);
  const yards = roll.yards;
  state.run = { runType: outlook.runType, side: outlook.side, outlook, roll, yards };
  state.handoffT = state.t;
  state.rpoGave = true;
  if (state.rpoRun) rpoDone(state, true); else if (state.mesh) meshDone(state, true);
  endPlay(state, { kind: "run", yards, td: roll.td, broke: roll.broke, note: `Handed off: ${yards >= 0 ? `+${yards}` : yards}.` });
}

function liveCommand(state, cmd) {
  if (state.ball.state !== "held" || state.qbDown || state.struggle) return false;
  if (state.rpoRun && rpoAsked(state) && cmd.type !== "look" && cmd.type !== "give") return false;
  switch (cmd.type) {
    case "look":
      setEyes(state, cmd);
      return true;
    case "move":
      if (cmd.manual) return steerQb(state, cmd);
      state.moveInput = { x: cmd.x, y: cmd.y, sprint: !!cmd.sprint };
      return true;
    case "throw":
      if (crossedLine(state)) return false;
      if (state.auto && cmd.id) return queueThrow(state, cmd);
      return throwTo(state, cmd);
    case "keep":
      if (!state.drop.option || state.qbPulled || state.t < 0.25 || state.t > state.drop.mesh) return false;
      keepIt(state, state.readSide);
      return true;
    case "throwAway":
      return throwAway(state);
    case "pull":
      // RPO: keep the ball at the mesh (as moving during it does).
      if (!state.drop.rpo || state.drop.run || state.ball.state !== "held" || state.t >= state.drop.mesh) return false;
      state.pullRequested = true;
      return true;
    case "give":
      if ((state.drop.rpo || state.drop.option) && !state.qbPulled && state.t < state.drop.mesh + 0.1) {
        handOff(state);
        return true;
      }
      return false;
    case "hitch":
      // Hitch up: one short step forward that keeps the platform set. Edge
      // rushers aim behind you, so they run past.
      if (!state.qbSet || state.qbRunner || state.scramble || state.t < (state.hitchCd || 0)) return false;
      state.hitchUntil = state.t + 0.28;
      state.hitchCd = state.t + 0.4;
      log(state, "hitch", "Hitch.");
      return true;
    case "climb":
    case "escape":
    case "run":
    case "plant":
      // setup.scramble (off by default): the QB moves in and out of the pocket.
      return state.setup.scramble ? pocketCommand(state, cmd) : false;
    case "slide":
      if (state.scramble && (state.qb.y > state.los || crossedLine(state))) {
        endPlay(state, { kind: "scramble", yards: state.qb.y - state.los, note: "Slid to give himself up." });
        return true;
      }
      return false;
    default:
      return false;
  }
}

// Free steering (a `move` with `manual`, only with setup.scramble): the player
// runs the QB himself, in the pocket and past the line. state.steered is kept
// from his first such move to the end of the snap; without it every rule
// below is as it was.
//   since     when he first steered
//   gaveBack  yards he has run backward as a runner, by the player's steering
//   retreated the same before he was a runner
// state.crossedAt (with setup.scramble) is when the QB first crossed the line
// with the ball.
function steerQb(state, cmd) {
  if (!state.setup.scramble) return false;
  const x = Number.isFinite(cmd.x) ? cmd.x : 0;
  const y = Number.isFinite(cmd.y) ? cmd.y : 0;
  if (!x && !y) {
    if (state.moveInput && state.moveInput.manual) state.moveInput = null;
    return true;
  }
  if (freeOn(state) && freeDrop(state)) {
    // Free scrambling: a press before his feet are his waits for them, and
    // a step in a boot leaves the designed roll going (updateFreeQb).
    state.moveInput = { x, y, sprint: !!cmd.sprint, manual: true };
    if (Number.isFinite(cmd.pace)) state.moveInput.pace = clamp(cmd.pace, 0, 1);
    if (state.free || freeReady(state)) {
      if (!state.steered) state.steered = { since: state.t, gaveBack: 0, retreated: 0, backing: false };
      state.escapeDir = 0;
      state.moveUntil = 0;
    }
    return true;
  }
  if (!state.steered) state.steered = { since: state.t, gaveBack: 0, retreated: 0, backing: false };
  state.moveInput = { x, y, sprint: !!cmd.sprint, manual: true };
  state.escapeDir = 0;
  state.moveUntil = 0;
  // Once he steers a boot himself the designed roll is over.
  if (state.drop.boot) state.bootPlanted = true;
  return true;
}

// A steered QB who has crossed the line stays a runner wherever he goes after.
const crossedLine = (state) => !!state.steered && state.crossedAt !== undefined;

// The scramble option's four moves. Climb: a step and a half up into the
// pocket, under an edge rush. Escape: out one side, flat past the tackle and
// then upfield toward the line, eyes still downfield. Run: tuck it and go.
// Plant: stop and set his feet to throw.
function pocketCommand(state, cmd) {
  const t = state.t;
  // cmd.decidedAt: when he chose to leave (a game that slows time for the
  // choice passes the press that opened it), for the grade's timing.
  if ((cmd.type === "escape" || cmd.type === "run") && Number.isFinite(cmd.decidedAt) && state.decidedAt === undefined) state.decidedAt = Math.min(cmd.decidedAt, t);
  // Not while he's catching the snap, riding a fake or meshing with the back.
  if (t < state.drop.setTime * 0.6 || state.blind || state.drop.option || state.drop.run || (state.drop.rpo && t < state.drop.mesh)) return false;
  const booting = state.drop.boot && !state.scramble && t < state.drop.setTime + 1.8;
  switch (cmd.type) {
    case "climb":
      if (state.scramble || state.qbRunner || booting || state.qb.y > state.los - 2.5) return false;
      state.moveInput = { x: 0, y: 1 };
      state.moveUntil = t + 0.45;
      state.escapeDir = 0;
      state.climbs = (state.climbs || 0) + 1;
      log(state, "climb", "Steps up.");
      return true;
    case "escape":
      if (state.qbRunner || booting) return false;
      state.escapeDir = cmd.dir < 0 ? -1 : 1;
      state.moveUntil = 0;
      state.moveInput = { x: state.escapeDir, y: 0, sprint: true };
      return true;
    case "run":
      if (state.tucked && state.moveInput && state.moveInput.manual) {
        state.moveInput = runLane(state);
        return true;
      }
      if (state.tucked) return false;
      state.tucked = state.t;
      state.moveUntil = 0;
      state.moveInput = runLane(state);
      log(state, "tuck", "Tucks it and runs.");
      return true;
    case "plant":
      if (state.qbRunner || state.tucked || !(state.escapeDir || state.moveUntil || booting)) return false;
      state.escapeDir = 0;
      state.moveUntil = 0;
      state.moveInput = booting ? { x: 0, y: -1 } : null;
      if (booting) state.bootPlanted = true;
      return true;
    default:
      return false;
  }
}

// Each tick of the scramble option: where the move in progress takes him.
function pocketSteer(state) {
  if (state.moveInput && state.moveInput.manual && (state.moveInput.x || state.moveInput.y)) return;
  const qb = state.qb;
  if (state.moveUntil && (state.t >= state.moveUntil || qb.y > state.los - 2)) {
    state.moveUntil = 0;
    state.moveInput = null;
  }
  if (state.tucked || state.qbRunner) {
    state.moveInput = runLane(state);
    return;
  }
  if (!state.escapeDir) return;
  // Running out of field: turn it up.
  if (qb.x < 3 || qb.x > FIELD_WIDTH - 3) {
    state.tucked = state.t;
    state.moveInput = runLane(state);
    return;
  }
  state.moveInput = { x: state.escapeDir, y: state.outsidePocket && qb.y < state.los - 2 ? 0.3 : 0, sprint: true };
}

// A running QB. Behind the line he picks the widest lane through the rush
// and the blocks and stays with it; past it he heads upfield and bends away
// from the nearest pursuit, the way a ball carrier does after the catch.
function runLane(state) {
  const qb = state.qb;
  // A designed boot keeps rolling its way until he's turned the corner.
  if (state.drop.boot && !state.scramble) return solidLanes(state) ? bendLane(state, { x: state.bootSide * 0.4, y: 1, sprint: true }) : { x: state.bootSide * 0.4, y: 1, sprint: true };
  if (qb.y < state.los && state.physics === 2 && state.escapeDir && !state.free) return bentLane(state);
  if (qb.y < state.los && solidLanes(state)) return openLane(state);
  if (qb.y < state.los) {
    const ahead = Math.max(3, state.los + 1.5 - qb.y);
    const lane = (dx) => {
      const to = { x: qb.x + dx, y: qb.y + ahead };
      let room = Math.min(to.x, FIELD_WIDTH - to.x) + 1;
      for (const d of state.defense) {
        if (d.down > 0 || d.y < qb.y - 1) continue;
        room = Math.min(room, pointSegment(d, qb, to).d);
      }
      // A straighter lane wins a tie; so does the one he's already in.
      return Math.min(room, 3) - Math.abs(dx) * 0.04 + (Math.abs(dx - (state.runLaneDx ?? 99)) < 0.6 ? 0.35 : 0);
    };
    let best = 0;
    let score = -Infinity;
    for (let dx = -9; dx <= 9; dx += 1) {
      const v = lane(dx);
      if (v > score) {
        score = v;
        best = dx;
      }
    }
    state.runLaneDx = best;
    return { x: best, y: ahead, sprint: true };
  }
  let ux = 0;
  let uy = 1;
  for (const d of state.defense) {
    if (d.down > 0) continue;
    const dx = qb.x - d.x;
    const dy = qb.y - d.y;
    const dist = hypot(dx, dy);
    if (dist > 7 || dist < 0.01) continue;
    const w = 1.6 / (dist * dist);
    ux += (dx / dist) * w;
    uy += (dy / dist) * w * 0.35;
  }
  if (qb.x < 2.5) ux = Math.max(ux, 0.2);
  if (qb.x > FIELD_WIDTH - 2.5) ux = Math.min(ux, -0.2);
  const way = { x: clamp(ux, -1.2, 1.2), y: Math.max(uy, 0.3), sprint: true };
  return solidLanes(state) ? bendLane(state, way) : way;
}

// ---------------------------------------------------------------- throws

// Fresh dice for the throw and the catch, so the oracle can replay a release
// with everything before it identical.
// The throw's dice (its error, the catch, what happens after) come from the
// snap's seed and the throw itself: the man thrown to and the step it left
// on, so a different throw gets different dice and one bad draw can't drop
// every ball on a snap. setup.throwSeed (the answer keys' replays) names the
// dice instead.
function reseedForThrow(state, targetId) {
  const which = state.setup.throwSeed !== undefined ? state.setup.throwSeed : `${targetId || "away"}:${Math.round(state.t / DT)}`;
  state.rng = createRng(`${state.setup.seed}:throw:${which}`);
}

function throwTo(state, cmd) {
  const qb = state.qb;
  if (qb.y > state.los + 0.3 || crossedLine(state)) return false; // past the line: no forward pass
  if (state.t < earliestRelease(state)) return false;
  if (state.noPass) return false;
  reseedForThrow(state, cmd.id);
  let aim;
  let targetId = cmd.id || null;
  if (state.screen && state.screen.men && cmd.id) aimOptionScreen(state, cmd.id);
  const maxY = state.screen && state.screen.rules && cmd.id ? screenThrow(state, cmd.id, screenSafe(state, cmd.id, cmd.commandT ?? state.t)) : null;
  if (cmd.id) {
    const r = state.byId[cmd.id];
    if (!r) return false;
    // (Free scrambling and the measured model lead for the ball that will leave his hand.)
    aim = leadPoint(state, r, state.pressure.level === "hurried" && (state.physics === 2 || (state.free && runFor(state, r, r, "bullet")) || (r.route && r.route.legal)) ? "bullet" : cmd.type2 || cmd.throwType || "bullet");
    if (cmd.offset) {
      aim.x += cmd.offset.x;
      aim.y += cmd.offset.y;
    }
    if (maxY != null) aim.y = Math.min(aim.y, maxY);
    else if (cmd.late && !cmd.offset) aim.y = lateAim(state, aim.y, cmd.late.at.y);
  } else {
    aim = { x: cmd.x, y: cmd.y };
    let best = 3.5;
    for (const r of state.receivers) {
      if (r.status === "blocking" || r.route?.stalk || r.screenBlock) continue;
      const d = hypot(r.x - aim.x, r.y - aim.y);
      if (d < best) {
        best = d;
        targetId = r.id;
      }
    }
  }
  let typeKey = cmd.throwType || "bullet";
  const pressure = state.pressure.level;
  if (pressure === "hurried" && typeKey !== "bullet") typeKey = "bullet";
  const hit = state.rushers.some((r) => hypot(r.x - qb.x, r.y - qb.y) < 1.25);
  const targetRec = targetId ? state.byId[targetId] : null;
  const targetClock = targetRec
    ? {
        edge: Math.min(targetRec.x, FIELD_WIDTH - targetRec.x),
        aimEdge: Math.min(aim.x, FIELD_WIDTH - aim.x),
        settled: targetRec.status === "settled",
        workingBack: !!(targetRec.route && targetRec.route.sideline && targetRec.route.sideline.phase === "back"),
        outward: targetRec.x < FIELD_WIDTH / 2 ? -targetRec.vx : targetRec.vx,
        stopClock: wantsClockStop(state),
      }
    : null;
  const chose = state.solid && cmd.id && !cmd.offset && readsLanes(state) ? cmd.laneChose || (cmd.t0 === undefined ? lanePressed(state, targetRec, pickThrow(state, targetRec, 1.2 + SHIFT), typeKey, LANE_HOW) : null) : null;
  state.throwInfo = {
    t: state.t,
    // When the player pressed throw (the release waits for his eyes).
    commandT: cmd.commandT ?? state.t,
    targetId,
    type: typeKey,
    platform: state.platform,
    pressure,
    hit,
    eyesOn: state.qbEyes?.id === targetId,
    keyboard: !!cmd.keyboard,
    lookedOff: lookedOff(state, targetId),
    stare: state.qbEyes?.stare || 0,
    beatDelta: beatDelta(state, state.physics === 2 ? cmd.commandT ?? state.t : state.t),
    readSnapshot: studiedUntil(state) === undefined && !(state.solid && unwatched(state)) ? readSnapshot(state, null, chose && chose.type === typeKey ? { id: cmd.id, type: typeKey } : null) : null, // (only the grade reads it)
    aim: { ...aim },
    qb: { x: qb.x, y: qb.y },
    targetClock,
  };
  if (state.solid && cmd.id && !cmd.offset && readsLanes(state)) {
    const lane = laneRecord(state, targetRec, typeKey, chose, LANE_HOW);
    if (lane) state.throwInfo.lane = lane;
  }
  // The screen invites the rush: a lob over it to the screen man isn't rattled
  // by bodies coming, only by getting hit or hurried.
  const feel = state.screen && !state.screen.option && targetId === state.screen.targetId && pressure === "muddy" ? "clean" : pressure;
  const flip = !!state.drop.shovel && !!targetId && state.byId[targetId].routeKey === "shovel";
  const run = state.free && !flip && !ridesRoll(state) ? freeThrow(state, aim, typeKey) : null;
  if (run) state.throwInfo.run = run.info || {};
  launch(state, aim, typeKey, { targetId, pressure: feel, hit, platform: state.platform, eyeAngle: state.qbEyes ? state.qbEyes.angle : Math.PI / 2, flip, run, ...(state.throwInfo.lane && state.throwInfo.lane.pace ? { pace: state.throwInfo.lane.pace } : null), ...(maxY != null ? { maxY } : cmd.id ? screenBand(state, cmd.id, aim) : null) }, state.rng);
  if (state.physics === 2) {
    state.throwInfo.windT = cmd.windT ?? state.t;
    state.throwInfo.dist = hypot(aim.x - qb.x, aim.y - qb.y);
    state.hitch = null;
  }
  state.phase = "air";
  if (state.screen && state.screen.option) joinOptionScreen(state, targetId, cmd.late);
  log(state, "throw", `${typeKey === "bullet" ? "Fires" : typeKey === "touch" ? "Lays it up" : "Lofts it"}${targetId ? ` for ${state.byId[targetId].label}` : ""}.`);
  return true;
}

// The QB has to catch the snap (gun) or open from the center before he can throw.
export function earliestRelease(state) {
  if (state.physics === 2 || (state.physics === undefined && state.dropKey && onNewClock(state.dropKey, state.playDef || CONCEPTS[state.concept]))) return firstRelease((state.formDef || FORMATIONS[state.formation]).qb);
  return (state.formDef || FORMATIONS[state.formation]).qb === "center" ? 0.6 : 0.42;
}

// Whether a route is far enough along to be thrown: a quick one (short, or a
// checkdown) from the snap, the rest once the receiver is past his first
// break or has settled. A screen waits for the man to slip out. The answer
// keys only weigh a throw from here on (oracle.js), and a simulated
// quarterback waits for it.
export function routeReady(r) {
  if (r.route && r.route.run && !r.route.run.left && r.status !== "settled") return runReady(r);
  if (!r.route || r.status === "settled") return true;
  if (r.route.key === "screen") return r.route.idx >= 1 || slippedOut(r);
  if (r.route.readyAt) return r.route.idx >= r.route.readyAt;
  return r.route.depth === "short" || !!r.route.check || r.route.idx >= 1 || !!(r.route.run && r.route.run.ready);
}

// A look-off: eyes held on a receiver at least 8 yards away from the target,
// then snapped back to throw.
function lookedOff(state, targetId) {
  const ll = state.lastLook;
  if (!ll || !targetId || ll.id === targetId || state.t - ll.t > 0.9) return false;
  const a = state.byId[ll.id];
  const b = state.byId[targetId];
  return !!(a && b && Math.abs(a.x - b.x) >= 8);
}

function throwAway(state) {
  const qb = state.qb;
  const minT = Math.max(state.drop.fake || 0, state.drop.rpo && !state.drop.run ? 0.3 : 0, state.clock ? Math.max(0.42, state.clock.snap) : Math.min(0.42, (state.drop.setTime || 0.5) * 0.55));
  if (qb.y > state.los + 0.3 || crossedLine(state) || state.ball.state !== "held" || state.blind || state.t < minT) return false;
  reseedForThrow(state);
  // Out of bounds past the receiver nearest a sideline, so it lands in his area.
  const out = state.receivers.filter((r) => r.status !== "blocking" && r.y > state.los - 1).sort((a, b) => Math.min(a.x, FIELD_WIDTH - a.x) - Math.min(b.x, FIELD_WIDTH - b.x))[0];
  const side = out ? (out.x < FIELD_WIDTH / 2 ? -1 : 1) : qb.x < state.ballX ? -1 : 1;
  const aim = { x: side < 0 ? -2.5 : FIELD_WIDTH + 2.5, y: Math.max(state.los + 4, out ? out.y + 2 : qb.y + 12) };
  state.throwInfo = { t: state.t, targetId: null, type: "lob", platform: state.platform, pressure: state.pressure.level, throwaway: true, beatDelta: beatDelta(state, state.t), readSnapshot: readSnapshot(state), qb: { x: qb.x, y: qb.y } };
  launch(state, aim, "lob", { throwaway: true, pressure: "clean", platform: "set", eyeAngle: atan2(aim.y - qb.y, aim.x - qb.x), noError: true }, state.rng);
  if (state.physics === 2) {
    state.throwInfo.commandT = state.t;
    state.throwInfo.windT = state.t;
    state.throwInfo.dist = hypot(aim.x - qb.x, aim.y - qb.y);
    state.hitch = null;
  }
  state.phase = "air";
  log(state, "throw", "Throws it away.");
  return true;
}

// freeThrow's answer for a throw to `r` now, or null.
function runFor(state, r, aim, typeKey) {
  if (!state.free || (state.drop.shovel && r && r.routeKey === "shovel") || ridesRoll(state)) return null;
  return freeThrow(state, aim, typeKey);
}

const hitNow = (state) => state.rushers.some((d) => hypot(d.x - state.qb.x, d.y - state.qb.y) < 1.25);

// The arm a throw to `aim` would leave with.
export function armFor(state, r, aim, typeKey) {
  const run = runFor(state, r, aim, typeKey);
  if (run) return runArm(state.knobs, run, hitNow(state), state.physics);
  return state.physics === 2 ? setArm(state.knobs, state.platform, hitNow(state), 2) : state.knobs.arm;
}

// The same arm with this snap's feel for the throw to him (ball.js throwFeel).
export function leadArm(state, r, aim, typeKey) {
  if (state.physics === 2) return armFor(state, r, aim, typeKey) * feelArm(throwFeel(state, r.id), typeKey, hypot(aim.x - state.qb.x, aim.y - state.qb.y));
  return state.free ? armFor(state, r, aim, typeKey) : state.knobs.arm;
}

// leadPoint under free scrambling: the cost of moving is worked out again at
// each guess of the spot, so the lead and the throw agree on the ball's speed.
function freeLead(state, r, typeKey) {
  const qb = state.qb;
  let px = r.x;
  let py = r.y;
  const body = state.physics === 2;
  const settled = !body && r.status === "settled" && !(r.route && r.route.legal);
  const hit = hitNow(state);
  let run = runFor(state, r, r, typeKey);
  const feel = throwFeel(state, r.id);
  let T = 0;
  for (let i = 0; i < (body ? LEAD.rounds : 6); i++) {
    const d = hypot(px - qb.x, py - qb.y);
    T = Math.max(0.18, d / throwSpeed(typeKey, d, runArm(state.knobs, run, hit, state.physics) * feelArm(feel, typeKey, d)));
    const fut = predictRoute(r, T, state, { thrown: true });
    const moved = hypot(fut.x - px, fut.y - py);
    px = fut.x;
    py = fut.y;
    run = runFor(state, r, fut, typeKey);
    if (settled || (i >= (body ? 1 : 3) && moved < (body ? LEAD.done : 0.02))) break;
  }
  if (body) ({ x: px, y: py } = meetLead(state, r, { x: px, y: py }, () => predictRoute(r, T / 2, state, { thrown: true }), T, sidelineEdge(state)));
  const reach = runReach(state.knobs, run);
  const d = hypot(px - qb.x, py - qb.y);
  if (d > reach) {
    px = qb.x + ((px - qb.x) * reach) / d;
    py = qb.y + ((py - qb.y) * reach) / d;
  }
  return { x: px, y: Math.min(py, Math.max(r.y, END_LINE_OPP - END_LINE_SETTLE)) };
}

// Where to put the ball so the receiver catches it in stride.
export function leadPoint(state, r, typeKey) {
  if (state.solid && readsLanes(state)) return laneLead(state, r, typeKey, LANE_HOW);
  return plainLead(state, r, typeKey);
}
// (lane-read.js moves that lead round a body in the lane.)
// The ball and the lead a route asks for, whoever stands in the lane: for
// watching, tick after tick, where one defender will be.
export const routeThrow = (state, r) => (state.physics === 2 ? pickThrow(state, r, 1.2 + SHIFT) : autoThrowType(state, r));
export const routeLead = (state, r, typeKey) => plainLead(state, r, typeKey);
const LANE_HOW = { lead: plainLead, arm: leadArm, ahead: (state, r, T) => predictRoute(r, T, state, { thrown: true }), moving: (state, r, type) => !!runFor(state, r, r, type) };
function plainLead(state, r, typeKey) {
  if (state.free && runFor(state, r, r, typeKey)) return freeLead(state, r, typeKey);
  const qb = state.qb;
  let px = r.x;
  let py = r.y;
  const settled = r.status === "settled" && !(r.route && r.route.legal);
  if (state.physics === 2) ({ x: px, y: py } = bodyLead(state, r, typeKey, setArm(state.knobs, state.platform, hitNow(state), 2), (T) => predictRoute(r, T, state, { thrown: true }), sidelineEdge(state)));
  else for (let i = 0; i < 4; i++) {
    const d = hypot(px - qb.x, py - qb.y);
    const T = d / throwSpeed(typeKey, d, state.knobs.arm);
    // The throw itself frees a held receiver (see contactStep).
    const fut = predictRoute(r, T, state, { thrown: true });
    px = fut.x;
    py = fut.y;
    if (settled) break;
  }
  // No farther than he can throw it, and in bounds at the back of the end zone.
  const reach = MAX_AIR * state.knobs.arm;
  const d = hypot(px - qb.x, py - qb.y);
  if (d > reach) {
    px = qb.x + ((px - qb.x) * reach) / d;
    py = qb.y + ((py - qb.y) * reach) / d;
  }
  return { x: px, y: Math.min(py, Math.max(r.y, END_LINE_OPP - END_LINE_SETTLE)) };
}

// Predict a route runner's position `T` seconds ahead along his path.
export function predictRoute(r, T, state, { thrown = false } = {}) {
  if (r.route && r.route.legal) {
    const at = screenManAhead(state, r, T, thrown);
    if (at) return at;
    // (In the scramble drill a late throw leads him no farther.)
    if (thrown) return screenLead(r, predictPath(r, T, state, thrown));
  }
  return predictPath(r, T, state, thrown);
}

function predictPath(r, T, state, thrown) {
  // Scramble drill: he has left his route and is working to a spot in the
  // QB's vision (see receiverStep), so that's where the ball has to go.
  if (state.scramble && state.t - state.scramble.t0 > 0.3 && r.route && !r.route.block && r.status !== "blocking") {
    const drill = state.free ? freeDrillTarget(state, r, T) : null;
    if (drill && drill.at) return drill.at;
    const tgt = drill || (state.solid ? drillSpot(state, r) : scrambleTarget(r, state.qb, state.los, state.scramble.dir));
    const legs = oldLegs(r);
    const vmax = legs.speed * 0.9;
    let x = r.x;
    let y = r.y;
    let v = Math.min(speedOf(r), vmax);
    const dt = 1 / 60;
    for (let t = 0; t < T - 1e-9; t += dt) {
      const h = Math.min(dt, T - t);
      const rem = hypot(tgt.x - x, tgt.y - y);
      if (rem < 0.05) break;
      const allowed = Math.min(vmax, Math.sqrt(2 * legs.decel * rem));
      v = v < allowed ? Math.min(allowed, v + legs.accel * h) : Math.max(allowed, v - legs.decel * h);
      const step = Math.min(rem, v * h);
      x += ((tgt.x - x) / rem) * step;
      y += ((tgt.y - y) / rem) * step;
    }
    return { x: clamp(x, 0.5, FIELD_WIDTH - 0.5), y: Math.min(y, Math.max(r.y, END_LINE_OPP - END_LINE_SETTLE)) };
  }
  if (state.playAction && sellsFake(state, r) && r.route.run && (r.status === "route" || r.status === "check")) {
    const f = fakeAhead(state, r, T, 0, thrown);
    return { x: clamp(f.x, 0.5, FIELD_WIDTH - 0.5), y: Math.min(f.y, Math.max(r.y, END_LINE_OPP - END_LINE_SETTLE)) };
  }
  if (r.route && r.route.run && (r.status === "route" || r.status === "check")) {
    const at = routeAhead(state, r, T, r.contact && !thrown ? Math.max(0, r.contact.until - state.t) : 0, thrown);
    const minEdge = !r.route.vertical ? Math.min(sidelineEdge(state), Math.max(0.5, Math.min(r.x, FIELD_WIDTH - r.x))) : 0.5;
    return { x: clamp(at.x, minEdge, FIELD_WIDTH - minEdge), y: Math.min(at.y, Math.max(r.y, END_LINE_OPP - END_LINE_SETTLE)) };
  }
  if (runsScreenRoute(state, r) && !r.screenBlock && r.status !== "blocking") return screenRouteAhead(state, r, T);
  // A back still in his check-release waits it out, then leaks out along his path.
  if (r.route && r.route.check && r.status === "check") {
    const wait = Math.max(0, r.route.delay + (r.releaseDelay || 0) - state.t);
    if (T <= wait) return { x: r.x, y: r.y };
    T -= wait;
  } else if (!r.route || r.status === "settled" || r.status === "blocking") {
    let px = r.x + r.vx * T * 0.3;
    if (r.status === "settled" && wantsClockStop(state)) {
      const edge = Math.min(SIDELINE_PAINT, Math.max(INSIDE, Math.min(r.x, FIELD_WIDTH - r.x)));
      px = clamp(px, edge, FIELD_WIDTH - edge);
    }
    return { x: px, y: Math.min(r.y + r.vy * T * 0.3, Math.max(r.y, END_LINE_OPP - INSIDE)) };
  } else {
    // A delayed release (a screen selling the block, an angle's pause).
    const wait = Math.max(0, (r.route.delay || 0) + (r.releaseDelay || 0) - state.t);
    if (T <= wait) return { x: r.x, y: r.y };
    T -= wait;
  }
  // March along his path in small steps the way the route step runs it:
  // accelerate to top speed, brake into a stop (planned on 0.75 of his decel)
  // and down to cutting speed for a sharp cut, lose some speed in a gentler
  // break, and keep going along the last leg past the end of the route.
  const legs = oldLegs(r);
  const vmax = legs.speed * (r.route.pace || 1);
  // In a defender's hands (third and short): slowed until he is let go, or
  // until the ball is thrown.
  const heldFor = r.contact && !thrown ? r.contact.until - state.t : 0;
  const decel = legs.decel;
  const vCut = Math.sqrt(2 * decel * 0.75);
  const pts = r.route.pts;
  // Against zone he sits down in his window (routeStep), so that's where
  // the ball is led to.
  const sits = (p) => p.stop || (p.settleVsZone && zoneFor(state, r));
  let i = r.route.idx;
  let x = r.x;
  let y = r.y;
  let v = speedOf(r);
  let sl = r.route.sideline ? { ...r.route.sideline } : null;
  let endBrake = null;
  const dt = 1 / 60;
  const turnAt = (k) => {
    const prev = k > 0 ? pts[k - 1] : r.home;
    const next = pts[k + 1];
    if (!next || !prev) return 0;
    return Math.abs(angleDiff(atan2(pts[k].y - prev.y, pts[k].x - prev.x), atan2(next.y - pts[k].y, next.x - pts[k].x)));
  };
  for (let t = 0; t < T - 1e-9; t += dt) {
    const h = Math.min(dt, T - t);
    if (endBrake) {
      v = Math.max(0, v - decel * h);
      x += endBrake.hx * v * h;
      y = Math.min(END_LINE_OPP - INSIDE, y + endBrake.hy * v * h);
      if (v <= 0.05) break;
      continue;
    }
    let tx;
    let ty;
    let vCap = vmax;
    let vEnd = vmax;
    let aBrake = decel;
    if (sl) {
      tx = sl.x;
      ty = sl.y;
      vCap = sl.phase === "back" ? legs.speed * SIDELINE_OUTLET_PACE : vmax;
      vEnd = 0;
      aBrake = decel * 0.75;
    } else if (i < pts.length) {
      tx = pts[i].x;
      ty = pts[i].y;
      const next = pts[i + 1];
      if (pts[i].stop) {
        vEnd = 0;
        aBrake = decel * 0.75;
      } else if (sits(pts[i])) vEnd = 0;
      else if (next && ((next.stop && next.y < ty) || turnAt(i) > Math.PI / 4)) vEnd = vCut;
      const edge = sidelineEdge(state);
      const canOutlet = (i === pts.length - 1 && !sits(pts[i])) || pts[i].x <= edge + 0.1 || pts[i].x >= FIELD_WIDTH - edge - 0.1;
      if (canOutlet && !pts[i].stop) {
        const l0 = hypot(tx - x, ty - y) || 1;
        const wall = sidelineBrakeWall(state, r, x, y, (tx - x) / l0, (ty - y) / l0, v);
        if (wall) {
          sl = { phase: "brake", x: wall.x, y: wall.y };
          tx = sl.x;
          ty = sl.y;
          vEnd = 0;
          aBrake = decel * 0.75;
        }
      }
    } else {
      const a = pts[pts.length - 2] || { x: r.home.x, y: r.home.y };
      const b = pts[pts.length - 1] || { x: x, y: y + 1 };
      const l = hypot(b.x - a.x, b.y - a.y) || 1;
      const ux = (b.x - a.x) / l;
      const uy = (b.y - a.y) / l;
      const wall = sidelineBrakeWall(state, r, x, y, ux, uy, v);
      if (wall) {
        sl = { phase: "brake", x: wall.x, y: wall.y };
        tx = sl.x;
        ty = sl.y;
        vEnd = 0;
        aBrake = decel * 0.75;
      } else {
        tx = x + ux * 50;
        ty = y + uy * 50;
      }
    }
    const rem = hypot(tx - x, ty - y);
    const hx = rem > 1e-6 ? (tx - x) / rem : 0;
    const hy = rem > 1e-6 ? (ty - y) / rem : 0;
    const vy = v * hy;
    if ((vy > 0.5 && END_LINE_OPP - y < (vy * vy) / (2 * decel) + END_LINE_SETTLE) || (y > END_LINE_OPP - END_LINE_SETTLE && hy > 0)) {
      endBrake = { hx, hy };
      v = Math.max(0, v - decel * h);
      x += hx * v * h;
      y = Math.min(END_LINE_OPP - INSIDE, y + hy * v * h);
      if (v <= 0.05) break;
      continue;
    }
    const allowed = Math.min(t < heldFor ? vCap * r.held : vCap, Math.sqrt(vEnd * vEnd + 2 * aBrake * Math.max(0, rem - 0.05)));
    v = v < allowed ? Math.min(allowed, v + legs.accel * h) : Math.max(allowed, v - decel * h);
    const step = v * h;
    if (sl) {
      if (step >= rem || rem < 0.25) {
        x = tx;
        y = ty;
        v = 0;
        if (sl.phase === "brake") {
          if (wantsClockStop(state)) break;
          const back = sidelineOutletTarget(state, x, y);
          sl = { phase: "back", x: back.x, y: back.y };
        } else {
          break;
        }
      } else if (rem > 1e-6) {
        x += hx * step;
        y += hy * step;
      }
    } else if (i < pts.length && step >= rem) {
      x = tx;
      y = ty;
      if (sits(pts[i])) break;
      if (vEnd === vmax) v *= 0.82; // speed lost in a gentler break
      i++;
    } else if (rem > 1e-6) {
      x += hx * step;
      y += hy * step;
    }
  }
  const edge = sidelineEdge(state);
  const minEdge = r.route && !r.route.vertical ? Math.min(edge, Math.max(0.5, Math.min(r.x, FIELD_WIDTH - r.x))) : 0.5;
  return { x: clamp(x, minEdge, FIELD_WIDTH - minEdge), y: Math.min(y, Math.max(r.y, END_LINE_OPP - END_LINE_SETTLE)) };
}

function beatDelta(state, t) {
  if (!state.beats) return 0;
  let best = Infinity;
  for (const b of state.beats) if (Math.abs(t - b) < Math.abs(best)) best = t - b;
  return best;
}

// Openness of every read at this instant, for grading and the film room.
// Yards from `at` to the nearest defender in coverage (a rusher who dropped counts).
export function windowAround(state, at) {
  let dd = Infinity;
  for (const d of state.defense) if (!d.rush || d.rush.phase === "dropped") dd = Math.min(dd, hypot(d.x - at.x, d.y - at.y));
  return dd;
}

// Run action: how long past the fake the hook men hold their run fits. A
// play fake convinces a quarters safety past this run read.
const RUN_ACTION_BITE = 0.45;
const FAKE_CONVINCES = 0.6;
// How far downhill a run-fit safety comes (yards past the line), for what
// share of the drop after the fake (times the run read), and how much of the
// fake a deep corner holds for.
const RUN_FIT_QUARTERS = 7;
const RUN_FIT_MIDDLE = 12;
const RUN_FIT_BOX = 4;
const RUN_FIT_DRAW = 0.6;
const RUN_FIT_DRAW_MIDDLE = 1;
// In man-free the corner on the post plays the man, not the fake, so the
// middle safety, his only help, gets back sooner.
const RUN_FIT_DRAW_FREE = 0.2;
const CORNER_BITE = 0.8;
const CORNER_BITE_QUARTERS = 0.65;

// The contest at the catch point for a throw to `r` now: where the ball would
// come down (leadPoint) and when, and how early the first defender in
// coverage, from any side, could be on it (CONTEST_REACH), after his reaction
// to the ball, as he's moving, and at his acceleration. `late` is his
// arrival less the ball's: below zero he's there first.
//
// The picture of who is open (readSnapshot) is this one rule for every
// throw: 0.7 at a dead heat, OPEN_PER_S more for each second he's late.
// Measured on about 14,000 throws, every family (deep, crossers, slants,
// outs, flats) completes about alike at the same margin, rising as it grows:
// under -0.25 s one in three or fewer, -0.25 to 0 about half, 0 to 0.25 two
// in three, past that four in five.
const OPEN_AT_HEAT = 0.7;
const OPEN_PER_S = 1.6;
// What a man in the throw's lane takes off the picture.
const LANE_COST = 0.3;
// Seconds for a defender to get within CONTEST_REACH of P once he reacts: he
// carries on as he's going through his reaction, stops if he's going away,
// then accelerates to top speed.
// The picture's own reach, set so its words predict the catch (measured on
// the over thrown on every snap with the wall and the catch's contest, and
// on every keyed throw by depth): a defender breaking on the ball slows as
// he gets to it (coverage.js reactToBall arrives), so the race to the catch
// point is run to within this of it. It isn't the catch's own measure
// (ball.js closingDistance), and it gives no extra reach for closing speed.
const CONTEST_REACH = 0.3;
// (On the measured model ball-read.js runs the defender out instead: what a
// turn or an overrun costs him decides most deep throws.)
function reachTime(d, P, react, reach = CONTEST_REACH) {
  const dx = P.x - d.x;
  const dy = P.y - d.y;
  const dist = hypot(dx, dy) || 1e-6;
  const v0 = (d.vx * dx + d.vy * dy) / dist;
  let D = Math.max(0, dist - reach - v0 * react);
  let t = 0;
  let v = v0;
  if (v < 0) {
    t += -v / d.attrs.decel;
    D += (v * v) / (2 * d.attrs.decel);
    v = 0;
  }
  const vmax = d.attrs.speed;
  const a = d.attrs.accel;
  const dAcc = (vmax * vmax - v * v) / (2 * a);
  if (D <= dAcc) return t + (Math.sqrt(v * v + 2 * a * D) - v) / a;
  return t + (vmax - v) / a + (D - dAcc) / vmax;
}

export function catchContest(state, r, thrown = null) {
  if (r.status === "blocking") return null;
  if (state.solid && readsLanes(state)) return (thrown && thrown.glance ? laneGlance : laneContestFor)(state, r, pickThrow(state, r, 1.2 + SHIFT), LANE_HOW, thrown);
  if (state.physics === 2) {
    // (A hurried throw is a bullet, whatever was asked for.)
    const kind = state.pressure.level === "hurried" ? "bullet" : autoThrowType(state, r);
    const P = leadPoint(state, r, kind);
    const arc = solveArc(state.qb, P, kind, leadArm(state, r, P, kind), undefined, feelZ(throwFeel(state, r.id), kind));
    const { late, by, room } = raceTo(state, P, arc.T, r.id, kind);
    return { late, by, T: arc.T, C: P, lane: inLane(state, arc, P), room };
  }
  const type = autoThrowType(state, r);
  const C = leadPoint(state, r, type);
  const qb = state.qb;
  const dist = hypot(C.x - qb.x, C.y - qb.y);
  const T = dist / throwSpeed(type, dist, leadArm(state, r, C, type));
  let late = Infinity;
  let by = null;
  for (const d of state.defense) {
    if (d.rush && d.rush.phase !== "dropped") continue;
    const react = d.ai.ballReact + (d.faceTarget ? 0 : 0.18);
    const tD = react + reachTime(d, C, react);
    if (tD - T < late) {
      late = tD - T;
      by = d.id;
    }
  }
  return { late, by, T, C, lane: laneMan(state, qb, C, type, r) };
}

// A man standing in the throwing lane, where the ball passes within his
// reach on its way (inFlightContest), past the first yards of the flight and
// short of the catch.
const LANE_REACH = 0.95;
function laneMan(state, qb, C, type, r) {
  const arc = solveArc(qb, C, type, leadArm(state, r, C, type));
  if (state.solid && readsLanes(state)) return inLane(state, arc, C, type, r.id);
  for (const d of state.defense) {
    if (d.rush && d.rush.phase !== "dropped") continue;
    const ps = pointSegment(d, qb, C);
    if (ps.d > LANE_REACH || ps.t * arc.dist < 2 || (1 - ps.t) * arc.dist < 1.5) continue;
    const z = ballHeightAt(arc, ps.t * arc.T);
    if (z >= 0.4 && z <= d.attrs.reach + 0.25) return d.id;
  }
  return null;
}

// `only(r)`: just these men, and without their separation (the answer key's scan).
// `thrown`: { id, type }, a ball chosen as it was pressed to clear a body,
// whose man is judged on it; or { glance: true } for the answer key's
// cheaper look (lane-read.js laneScan).
export function readSnapshot(state, only = null, thrown = null) {
  const out = [];
  const qb = state.qb;
  for (const r of state.receivers) {
    if (r.status === "blocking" || (only && !only(r))) continue;
    let dd = Infinity;
    let near = null;
    const ahead = only ? null : predictRoute(r, 0.5, state);
    if (ahead) for (const d of state.defense) {
      if (d.rush && d.rush.phase !== "dropped") continue;
      const dist = Math.min(hypot(d.x - r.x, d.y - r.y), hypot(d.x - ahead.x, d.y - ahead.y) + 0.4);
      if (dist < dd) {
        dd = dist;
        near = d;
      }
    }
    const depth = r.y - state.los;
    // A man out of bounds can't make a catch: never open.
    const c = outOfBounds(r) ? null : catchContest(state, r, thrown && thrown.glance ? thrown : thrown && thrown.id === r.id ? thrown.type : null);
    // A man in the lane gets a hand on it as it passes him often enough to cost
    // the picture about a fifth of a second.
    if (c && c.risk !== undefined) {
      const look = OPEN_AT_HEAT + OPEN_PER_S * c.late;
      out.push({ id: r.id, label: r.label, readNum: r.readNum, sep: dd, depth, open: throughLane(look, c.risk, c.pick), near: near ? near.id : null, contest: c.by, risk: c.risk, look: clamp(look, 0, 1.4) });
      if (c.held) out[out.length - 1].held = true;
      continue;
    }
    const open = c ? clamp(OPEN_AT_HEAT + OPEN_PER_S * c.late - (c.lane ? (state.physics === 2 ? READ.lane : LANE_COST) : 0), 0, 1.4) : 0;
    out.push({ id: r.id, label: r.label, readNum: r.readNum, sep: dd, depth, open, near: near ? near.id : null, contest: c ? c.by : null });
  }
  return out;
}

// ---------------------------------------------------------------- tick

export function step(state, dt = DT) {
  if (state.phase === "dead") return;
  if (state.phase === "presnap") return presnapStep(state, dt);
  state.t += dt;
  const t = state.t;
  for (const p of state.offense) recordTrail(p, t);
  for (const p of state.defense) recordTrail(p, t);
  state.pocketCollapse = state.lastBeat !== undefined && t > state.lastBeat + 0.35 ? clamp((t - state.lastBeat - 0.35) * 0.9, 0, 1.2) : 0;
  if (state.struggle) return struggle(state, dt);
  if (state.runFit && state.phase !== "live") dropFit(state);
  if (state.runFit && state.phase === "live") return updateEyes(state, dt), fitStep(state, dt) && handOff(state);
  if (state.phase === "live" || state.phase === "air") {
    updateQb(state, dt);
    if (state.free) freeDefenseTick(state, dt);
    if (state.free) trackFeet(state, dt);
    updateEyes(state, dt);
    releaseQueuedThrow(state);
    for (const r of state.receivers) receiverStep(state, r, dt);
    for (const b of state.blockers) if ((b.pos === "OL" || b.status === "blocking") && !(b.screenBlock && b.screenBlock.released && b.pos === "OL") && !takingHandoff(state, b) && !(state.playAction && sellsFake(state, b)) && !(state.rpoRun && (rpoTakes(state, b) || rpoLine(state, b, dt))) && !(state.free && freeBlock(state, b, dt))) blockStep(state, b, dt);
    const back = state.byRole.rb;
    if (back && takingHandoff(state, back)) {
      if (state.mesh) meshStep(state, back, dt);
      else {
        const m = meshPoint(state);
        back.faceTarget = null;
        steer(back, m.x, m.y, dt, { arrive: false, speedFrac: 0.8 });
      }
    }
    if (state.screen) screenStep(state, null, dt);
    if (state.screen && state.screen.kind) for (const b of state.offense) keepApart(state, b, dt);
    if (state.screen && state.screen.rules) screenContact(state);
    for (const d of state.defense) {
      defenderStep(state, d, dt);
      // Hip flip: a zone defender who stops facing the QB has committed.
      const faced = !!d.faceTarget;
      if (d._faced && !faced && state.ball.state === "held" && !d.rush) d.hipFlipAt = state.t;
      d._faced = faced;
    }
    if (state.blocks) trackBlocks(state);
    if (state.free) freeClimb(state);
    if (state.phase === "live") {
      if (state.qbRunner) escortBlocks(state, state.qb);
      state.pressure = pressureRead(state);
      checkSack(state);
      if (state.drop.option && state.ball.state === "held" && !state.qbPulled && !state.struggle) {
        const mv = state.moveInput;
        if (mv && (mv.x || mv.y) && !mv.manual && state.t > 0.25 && !(state.rpoRun && rpoAsked(state))) keepIt(state, mv.x || state.readSide);
        else if (state.t >= state.drop.mesh) handOff(state);
      }
      // RPO: moving during the mesh pulls the ball; you keep it to throw or run.
      if (state.drop.rpo && state.ball.state === "held" && state.t < state.drop.mesh && state.moveInput && (state.moveInput.x || state.moveInput.y) && (!state.moveInput.manual || freePulls(state))) state.pullRequested = true;
      if (state.drop.rpo && state.ball.state === "held" && state.t >= state.drop.mesh && !state.qbPulled && !state.struggle) {
        // No throw during the mesh: the ball rides to the back, unless he
        // pulled it or has already pressed to throw (he keeps it to throw).
        if ((state.pullRequested || state.throwQueue) && !state.drop.run && !(state.rpoRun && rpoAsked(state))) {
          state.qbPulled = true;
          if (state.rpoRun) rpoDone(state, false); else if (state.mesh) meshDone(state, false);
        }
        else if (!backToMesh(state)) handOff(state);
      }
    }
  }
  if (state.phase === "air") airStep(state, dt);
  if (state.phase === "yac") yacStep(state, dt);
  if (state.lateHolds) afterThrowStep(state, dt);
  if (state.solid) solidStep(state, dt, state.struggle ? "struggle" : "play");
  for (const p of state.offense) integrate(p, dt);
  for (const p of state.defense) integrate(p, dt);
  if ((state.analysis || state.checkTrack) && state.phase === "live" && !state.throwQueue && !state.struggle && state.ball.state === "held") trackCheck(state, readSnapshot);
  // (Kept up each step, so the cue and a press read the same plan.)
  if (state.screen && state.screen.men && state.phase === "live" && !state.throwQueue && !state.qbRunner && state.ball.state === "held" && t > state.screen.rules.turnAt) state.screen.plan = latePlan(state, state.screen.rules.id);
  if (state.phase === "live" && t > 9 && !state.struggle) {
    if (state.steered && state.qbRunner) endPlay(state, { kind: "scramble", yards: state.qb.y - state.los, note: "The whistle ended the run." });
    else endPlay(state, { kind: "sack", yards: state.qb.y - state.los, note: "Held it forever." });
  }
}

// From contact to the whistle (contact.js): the result is settled, and the
// play ends where he goes down.
function struggle(state, dt) {
  const end = struggleStep(state, dt);
  if (state.solid) solidStep(state, dt, "struggle");
  for (const p of state.offense) integrate(p, dt);
  for (const p of state.defense) integrate(p, dt);
  if (!end) return;
  const c = state.byId[state.tackle.carrier];
  if (end.kind === "int") endPlay(state, { ...end, returnTo: c.y });
  else endPlay(state, { ...end, yards: end.kind === "sack" ? Math.min(0, c.y - state.los) : c.y - state.los });
}

function presnapStep(state, dt) {
  // The clock holds in the huddle; it starts when the huddle breaks.
  if (!state.huddleFrozen) state.playClock -= dt;
  state.t += dt;
  // Time at the line, not since the huddle: the snap plays the same however
  // long the call took (the answer key sets at the line at once).
  const lineT = state.t - (state.atLineT ?? 0);
  updateEyes(state, dt);
  runCalledMovement(state);
  if (state.phase !== "presnap") return;
  if (state.playClock <= 0) {
    state.result = { kind: "delay", yards: -5, note: "Delay of game. The play clock hit zero." };
    state.phase = "dead";
    return;
  }
  // Tells: as the clock runs down, defenders drift from the look they show to
  // where they really need to be. Hard counts make them flinch early.
  // Keep a full SNAP_TICK (0.50 s > STEP.takes 0.42 s + STEP.late 0.07 s)
  // between moving tell steps so a hard count or dummy call that burns
  // playClock right before a 0.5 s boundary never stacks two 1.20 yd steps
  // in gameday's createBefore while the first step is still easing.
  const tick = tickOf(state.playClock);
  const tellCooled =
    state.lastTellStepT === undefined || state.t - state.lastTellStepT >= SNAP_TICK - 1e-4;
  const stepNow = state.atLine && state.tellTick !== tick && tellCooled;
  if (stepNow) state.tellTick = tick;
  const tell = tellAt(state, tick * SNAP_TICK);
  state.tell = tell;
  // The defense waits at its alignment until the offense sets at the line,
  // so the line plays the same however long the huddle took.
  updateMotion(state, dt);
  if (state.atLine) {
    if (stepNow) stepTellTick(state, tell);
    else {
      const ra = state.realign && state.realign.active ? state.realign : null;
      for (const d of state.defense) {
        if (state.motion && !state.motion.done && (d.id === state.motion.followerId || state.motion.settle)) continue;
        if (ra && !(ra.byId.get(d.id)?.done ?? true)) continue;
        d.vx = 0;
        d.vy = 0;
      }
    }
  }
  stepShiftRealign(state, dt);
  if (state.motion && !state.motion.done && !state.motion.settle && state.motion.followerId) {
    const f = state.byId[state.motion.followerId];
    if (f) {
      const p = state.byId[state.motion.id];
      const returning = state.motion.type === "return" && state.motion.idx >= 1;
      const retSpot = returning ? tellSpot(state, f, state.tell || 0) : null;
      const tx = returning ? retSpot.x : (p ? p.x + (p.x < state.ballX ? 0.8 : -0.8) : f.x);
      const travelDir = Math.abs(tx - f.x) > 0.15 ? Math.sign(tx - f.x) : 0;
      const fPrev = { x: f.x, y: f.y };
      const fPrevFace = f.facing;
      integrate(f, dt);
      projectSingleClear(state, f, MIN_DEFENDER_GAP, travelDir, fPrev, f.attrs.speed * dt);
      const fSp = speedOf(f);
      const fArriving =
        (returning && hypot(retSpot.x - f.x, retSpot.y - f.y) < 0.9 && fSp < 3.5) ||
        (state.motion.idx === state.motion.path.length - 1 && Math.abs(tx - f.x) < 0.9 && fSp < 3.2);
      const fSteepBack = f.vy > 0 && f.vy > Math.abs(f.vx) * 0.85;
      const fReversingX = returning && f.vx * (retSpot.x - f.x) < 0;
      let fWant;
      if (fArriving || (fSteepBack && (Math.abs(f.vx) < 2.2 || fReversingX || Math.abs(angleDiff(fPrevFace, -Math.PI / 2)) < 0.6))) {
        fWant = -Math.PI / 2;
      } else if (fSp > 0.6) {
        fWant = atan2(f.vy, f.vx);
        if (f.vy > 0 && Math.abs(fWant - Math.PI / 2) < 0.85) {
          fWant = f.vx >= 0 ? Math.PI / 2 - 0.85 : Math.PI / 2 + 0.85;
        }
      } else if (returning) {
        fWant = -Math.PI / 2;
      }
      if (fWant !== undefined) {
        f.facing = rotatePresnapFront(fPrevFace, fWant, -Math.PI / 2, (fArriving ? 11 : 8.5) * dt);
      } else {
        f.facing = fPrevFace;
      }
    }
  }
  for (const p of state.offense) {
    if (state.motion && !state.motion.done && !state.motion.settle && p.id === state.motion.id) {
      const m = state.motion;
      const pPrevFace = p.facing;
      integrate(p, dt);
      if (m.clear) layClear(p, m, dt);
      const wp = m.path[m.idx];
      const last = m.idx === m.path.length - 1;
      // Going round a teammate he keeps facing the way the motion runs.
      const way = m.clear || p;
      const dEnd = hypot(wp.x - way.x, wp.y - way.y);
      const pSp = speedOf(way);
      const pArriving = last && dEnd < 0.95 && pSp < 3.8;
      let pWant;
      if (pArriving) pWant = Math.PI / 2;
      else if (pSp > 0.6) {
        pWant = atan2(way.vy, way.vx);
        if (m.type !== "orbit" && way.vy < 0 && Math.abs(pWant + Math.PI / 2) < 0.85) {
          pWant = m.dir >= 0 ? -Math.PI / 2 + 0.85 : -Math.PI / 2 - 0.85;
        }
      } else if (m.type === "return" && m.idx >= 1) pWant = Math.PI / 2;
      if (pWant !== undefined) {
        p.facing = rotatePresnapFront(pPrevFace, pWant, Math.PI / 2, 11 * dt);
      } else {
        p.facing = pPrevFace;
      }
    }
  }
  if (state.qbEyes && state.qbEyes.id) {
    const p = state.byId[state.qbEyes.id];
    if (p) {
      state.qbEyes.x = p.x;
      state.qbEyes.y = p.y;
    }
  }
  if (state.atLine && Math.floor(lineT * 4) !== Math.floor((lineT - dt) * 4)) predictProtection(state);
}

// Off schedule under setup.freeScramble, with the rush as it was when he
// committed to leaving.
function leavePocket(state, dir, ax, ay) {
  const p = freeLeave(state, ax, ay);
  state.decidedAt = p.t;
  state.scramble = { t0: state.t, dir, pressure: p.pressure, ttc: p.ttc, rusherId: p.rusherId };
  log(state, "scramble", "Scramble drill!");
}

// The QB under setup.freeScramble, from his first steered step or his
// assisted run. Returns false until then.
function updateFreeQb(state, dt) {
  const qb = state.qb;
  const t = state.t;
  const input = state.moveInput;
  const manual = input && input.manual && (input.x || input.y) && freeReady(state) ? input : null;
  if (!state.free) {
    if (!manual && !freeTuck(state)) return false;
    if (manual) startFree(state);
    else startFree(state).tuck = true;
  }
  const f = state.free;
  if (manual) {
    state.escapeDir = 0;
    state.moveUntil = 0;
    if (state.hitchUntil > t) state.hitchUntil = t;
  }
  if (!state.steered) state.steered = { since: t, gaveBack: 0, retreated: 0, backing: false };
  if (f.broke !== null && freeResume(state, manual, dt)) {
    state.qbDrift = 0;
    if (state.drop.boot) state.bootPlanted = false;
  }
  if (f.broke === null) {
    const assisted = input && !input.manual && (input.x || input.y);
    if (assisted && (state.qbSet || t > state.drop.setTime * 0.6)) {
      state.setPoint = freeBreak(state, input, dt);
      if (state.bootPlanted && !input.sprint) {
        freePlant(state);
        f.body.coast = true;
      }
    } else if (!state.qbSet || f.ride || (manual && freeRiding(state))) {
      const wasSet = state.qbSet;
      const riding = freeRiding(state);
      if (riding && freeRide(state, manual, dt)) {
        if (f.ride.again) {
          // The drop taken up again after a brief breakout.
          if (t < state.drop.setTime) state.platform = "dropping";
          else if (state.drop.boot) {
            state.platform = "moving";
            state.resetUntil = t + 0.22;
          } else if (f.ride.lag) state.platform = "resetting";
          else {
            state.platform = "set";
            log(state, "set", "Top of the drop.");
            freeSettle(state);
          }
        } else if (!wasSet && t >= state.drop.setTime) {
          state.qbSet = true;
          state.platform = "set";
          state.setPoint = { x: qb.x - f.ride.ox, y: qb.y - f.ride.oy };
          log(state, "set", "Top of the drop.");
          if (!state.drop.boot) freeSettle(state);
        } else if (wasSet) {
          state.platform = "moving";
          state.resetUntil = t + 0.22;
        }
        if (!state.outsidePocket && Math.abs(qb.x - state.ballX) > 2 * LINE_SPLIT + 1.3) state.outsidePocket = true;
        freeTrack(state, manual || { x: 0, y: 0 }, dt);
        return true;
      }
      if (riding) state.setPoint = freeBreak(state, manual, dt);
      else freeSettle(state);
    } else f.broke = t;
  }
  if (!state.qbSet || (state.drop.boot && !state.bootPlanted) || state.platform === "dropping") {
    if (!state.setPoint) state.setPoint = { x: state.dropTarget.x, y: state.dropTarget.y };
    state.qbSet = true;
    state.blind = false;
    if (state.drop.boot) state.bootPlanted = true;
    if (state.platform === "dropping") state.platform = "moving";
  }
  if (state.hitchUntil && t < state.hitchUntil) {
    freeAssist(state, { x: 0, y: 1, hitch: true }, dt);
    state.platform = "set";
    if (state.setPoint) state.setPoint.y = Math.max(state.setPoint.y, qb.y);
    freeTrack(state, { x: 0, y: 0 }, dt);
    return true;
  }
  if (state.auto && state.qbRunner && !manual) state.moveInput = { x: (state.readSide || 1) * 0.3, y: 1, sprint: true };
  pocketSteer(state);
  let mv = state.moveInput || { x: 0, y: 0 };
  // A planted boot's marker (pocketCommand) only says to stand.
  if (!mv.manual && state.drop.boot && !mv.x && mv.y < 0 && !mv.sprint) mv = { x: 0, y: 0 };
  if (!state.outsidePocket && Math.abs(qb.x - state.ballX) > 2 * LINE_SPLIT + 1.3) state.outsidePocket = true;
  if (mv.manual ? !!manual : Math.abs(mv.x) + Math.abs(mv.y) > 0) {
    if (mv.manual) freeMove(state, mv, dt);
    else freeAssist(state, mv, dt);
    state.platform = "moving";
    state.resetUntil = t + 0.22;
  } else {
    freeBrake(state, dt);
    if (f.top > 0) {
      state.platform = "moving";
      state.resetUntil = t + 0.22;
    } else {
      if (state.platform === "moving") state.platform = "resetting";
      if (state.platform === "resetting" && t >= (state.resetUntil || 0) && speedOf(qb) < 1) state.platform = "set";
    }
  }
  const sp = state.setPoint || state.dropTarget;
  state.qbDrift = clamp((sp.y - qb.y - 0.8) / 2.5, 0, 1);
  const side = freeTrack(state, mv, dt);
  if (side && !state.scramble) leavePocket(state, side);
  const steered = state.steered;
  const minY = END_LINE_OWN + 0.5;
  if (qb.y + qb.vy * dt < minY) {
    qb.y = Math.max(minY, qb.y);
    if (qb.vy < 0) qb.vy = 0;
  }
  if (qb.y > state.los + 0.3 && state.ball.state === "held") {
    if (!state.scramble) leavePocket(state, Math.sign(mv.x || qb.x - state.ballX) || 1, 0, 1);
    state.qbRunner = true;
  }
  if (mv.manual) steered.backing = mv.y < 0;
  else if (mv.x || mv.y) steered.backing = false;
  if (steered.backing && qb.vy < 0) steered[state.qbRunner ? "gaveBack" : "retreated"] -= qb.vy * dt;
  if (state.qbRunner && state.crossedAt === undefined && qb.y > state.los + 0.3) state.crossedAt = t;
  if (state.qbRunner && qb.y >= GOAL_OPP) {
    endPlay(state, { kind: "scramble", yards: GOAL_OPP - state.los, td: true, note: "Walked it in!" });
  } else if (qb.x < 0 || qb.x > FIELD_WIDTH) {
    endPlay(state, { kind: state.qb.y > state.los || crossedLine(state) ? "scramble" : "sack", yards: qb.y - state.los, note: "Ran out of bounds.", oob: true });
  }
  return true;
}

function updateQb(state, dt) {
  const qb = state.qb;
  const drop = state.drop;
  const t = state.t;
  if (state.ball.state !== "held" && state.phase !== "live") {
    if (state.free) {
      if (state.free.ride) freeSettle(state, true);
      freeBrake(state, dt);
      freeTrack(state, { x: 0, y: 0 }, dt);
      return;
    }
    brake(qb, dt);
    return;
  }
  if ((state.free || (state.moveInput && state.moveInput.manual && freeDrop(state)) || freeTuck(state)) && updateFreeQb(state, dt)) return;
  const manualBlocked = !state.qbRunner && (state.blind || state.drop.run || (state.drop.option && !state.optionKeep) || (state.drop.rpo && !state.qbPulled && t < state.drop.mesh));
  if (!state.qbSet) {
    // Scripted drop: catch the snap, get to the launch point on time.
    const s = clamp(t / drop.setTime, 0, 1);
    let target;
    if (drop.fake && t < drop.fake) {
      const rb = state.byRole.rb;
      const fakeX = rb ? lerp(state.qbStart.x, rb.home.x, 0.6) : state.qbStart.x;
      target = { x: fakeX, y: state.qbStart.y - 1 };
      state.blind = true;
    } else {
      state.blind = false;
      target = { x: lerp(state.qbStart.x, state.dropTarget.x, s), y: lerp(state.qbStart.y, state.dropTarget.y, Math.min(1, s * 1.15)) };
    }
    if (state.dropPlan) dropStep(state, qb, t, dt);
    else steer(qb, target.x, target.y, dt, { arrive: true });
    if (t >= drop.setTime) {
      state.qbSet = true;
      state.platform = "set";
      state.setPoint = { x: qb.x, y: qb.y };
      log(state, "set", "Top of the drop.");
    }
    if (state.moveInput && (state.moveInput.x || state.moveInput.y) && t > drop.setTime * 0.6 && (!state.moveInput.manual || !manualBlocked)) {
      state.qbSet = true;
      state.setPoint = { x: state.dropTarget.x, y: state.dropTarget.y };
      // Steered out of the drop: he plants and goes, with none of the drop's
      // momentum left against the way he was sent.
      if (state.moveInput.manual) {
        const l = hypot(state.moveInput.x, state.moveInput.y);
        const ux = state.moveInput.x / l;
        const uy = state.moveInput.y / l;
        const along = Math.max(0, qb.vx * ux + qb.vy * uy);
        qb.vx = ux * along;
        qb.vy = uy * along;
      }
    }
    return;
  }
  if (state.rpoRun && state.optionKeep && rpoRides(state, qb, dt)) return;
  if (state.hitchUntil && t < state.hitchUntil) {
    leaveStep(state, qb);
    oldMoveDir(qb, 0, 1, 0.33, dt);
    state.platform = "set";
    if (state.setPoint) state.setPoint.y = Math.max(state.setPoint.y, qb.y);
    return;
  }
  const manualMove = !manualBlocked && !!(state.moveInput && state.moveInput.manual && (state.moveInput.x || state.moveInput.y));
  // A kept ball runs itself: downhill, through the edge the end vacated.
  if (state.auto && state.qbRunner && !manualMove) state.moveInput = { x: (state.readSide || 1) * 0.3, y: 1, sprint: true };
  if (state.setup.scramble && !state.optionKeep) pocketSteer(state);
  let mv = manualBlocked && state.moveInput && state.moveInput.manual ? { x: 0, y: 0 } : state.moveInput || { x: 0, y: 0 };
  // Boot: keep rolling "high and slow" unless the player sprints, steers manually, or plants.
  if (state.drop.boot && !state.scramble && t < state.drop.setTime + 1.8 && !mv.manual) {
    const plant = state.bootPlanted || (mv.x && Math.sign(mv.x) !== state.bootSide) || mv.y < 0;
    if (plant) mv = { x: 0, y: 0 };
    else if (!mv.x && !mv.y) mv = { x: state.bootSide, y: 0.12, boot: true };
  }
  // Pull and bounce: the first half-second of a keep goes for the vacated edge.
  if (state.optionKeep && !state.rpoRun && t - state.scramble.t0 < 0.5) mv = { x: state.readSide * 0.75, y: 1, sprint: true };
  if (state.optionKeep && !state.rpoRun && !mv.manual && (mv.x || mv.y) && solidLanes(state)) mv = bendLane(state, mv);
  const moving = Math.abs(mv.x) + Math.abs(mv.y) > 0;
  const tackleBox = 2 * LINE_SPLIT + 0.9;
  if (!state.outsidePocket && Math.abs(qb.x - state.ballX) > tackleBox + 0.4) {
    state.outsidePocket = true;
  }
  // Steered with the ball tucked, he runs at a runner's pace.
  const running = !!mv.manual && !!(state.tucked || state.qbRunner);
  if (state.rpoRun && state.optionKeep) {
    rpoKeepStep(state, qb, mv, state.auto && !manualMove, dt);
    state.platform = "moving";
    state.resetUntil = t + 0.22;
  } else if (moving) {
    const escaping = mv.sprint || state.outsidePocket || state.scramble || running;
    // The designed boot roll is not a scramble: his receivers stay on their routes.
    const bootRoll = state.drop.boot && (mv.manual ? mv.y <= 0 : !mv.y);
    if (escaping && !state.scramble && !mv.boot && !bootRoll && (mv.sprint || running || Math.abs(qb.x - state.ballX) > tackleBox + 1.2)) {
      // What the rush looked like when he left (for the film room).
      state.scramble = { t0: t, dir: Math.sign(mv.x || qb.x - state.ballX) || 1, pressure: state.pressure.level, ttc: state.pressure.ttc, rusherId: state.pressure.rusherId || null };
      log(state, "scramble", "Scramble drill!");
    }
    const frac = state.scramble || running ? 1 : mv.boot ? 0.4 : mv.sprint && state.drop.boot ? 0.9 : 0.42;
    // First step: from a standstill the QB pushes off at once, so input reads
    // on the next frame instead of after a quarter second of acceleration.
    if (state.hitch) leaveStep(state, qb);
    if (speedOf(qb) < 1 && !mv.boot) {
      const l = hypot(mv.x, mv.y) || 1;
      const push = state.scramble || mv.sprint || running ? 3 : 2;
      qb.vx = (mv.x / l) * push;
      qb.vy = (mv.y / l) * push;
      qb.facing = atan2(mv.y, mv.x);
    }
    if (mv.boot && state.dropPlan) rollStep(state, qb, dt);
    else oldMoveDir(qb, mv.x, mv.y, frac, dt);
    if (state.hitch) state.hitch = null;
    state.platform = "moving";
    state.resetUntil = t + 0.22;
  } else if (state.dropPlan && state.platform === "set" && !state.scramble && !state.qbRunner && !state.steered && (pocketStep(state, qb, dt) || (state.rpoRun && rpoQbStep(state, qb, dt)))) {
    // A small step in the pocket, his platform kept.
  } else {
    oldBrake(qb, dt);
    if (state.platform === "moving") state.platform = "resetting";
    if (state.platform === "resetting" && t >= state.resetUntil && speedOf(qb) < 1) state.platform = "set";
  }
  const sp = state.setPoint || state.dropTarget;
  state.qbDrift = clamp((sp.y - qb.y - 0.8) / 2.5, 0, 1);
  const steered = state.steered;
  if (steered) {
    const minY = END_LINE_OWN + 0.5;
    if (qb.y + qb.vy * dt < minY) {
      qb.y = Math.max(minY, qb.y);
      if (qb.vy < 0) qb.vy = 0;
    }
    if (qb.y > state.los + 0.3 && state.ball.state === "held") {
      if (!state.scramble) {
        state.scramble = { t0: t, dir: Math.sign(mv.x || qb.x - state.ballX) || 1, pressure: state.pressure.level, ttc: state.pressure.ttc, rusherId: state.pressure.rusherId || null };
        log(state, "scramble", "Scramble drill!");
      }
      state.qbRunner = true;
    }
    // Ground given back on purpose, the coast after he lets go included.
    if (mv.manual) steered.backing = mv.y < 0;
    if (steered.backing && qb.vy < 0) steered[state.qbRunner ? "gaveBack" : "retreated"] -= qb.vy * dt;
  } else if (state.scramble && qb.y > state.los + 0.5 && state.ball.state === "held") {
    state.qbRunner = true;
  }
  if (state.setup.scramble && state.qbRunner && state.crossedAt === undefined && qb.y > state.los + 0.3) state.crossedAt = t;
  if (state.qbRunner && qb.y >= GOAL_OPP) {
    endPlay(state, { kind: "scramble", yards: GOAL_OPP - state.los, td: true, note: "Walked it in!" });
    return;
  }
  if (qb.x < 0 || qb.x > FIELD_WIDTH) {
    endPlay(state, { kind: state.qb.y > state.los || crossedLine(state) ? "scramble" : "sack", yards: qb.y - state.los, note: "Ran out of bounds.", oob: true });
  }
}

// The QB's eyes on their own: the first read through the drop, the next read
// on each beat after it, the checkdown after the last.
const EYE_STEP = 0.5;
// The least time the eyes hold the route under the post safety.
const HOLD_EYES = 0.75;
// How long past the fake he keeps them there, for the safety to see it.
const HOLD_PAST = 0.2;
function progressionTarget(state) {
  const reads = state.reads;
  if (!reads.length) return null;
  // A call built on holding the post safety with the eyes (`holdEyes`): on
  // the route under him through the fake, then the progression.
  const activePlay = state.playDef || CONCEPTS[state.concept];
  const hold = activePlay && activePlay.holdEyes;
  const held = hold && state.byRole[hold];
  if (held && held.route && state.t <= Math.max(state.drop.fake || 0, HOLD_EYES) + HOLD_PAST) return held.id;
  const t0 = state.beats[0] - 0.15;
  const i = state.t < t0 ? 0 : Math.min(reads.length - 1, 1 + Math.floor((state.t - t0) / EYE_STEP));
  return reads[i].id;
}

// A throw goes where the eyes go: he turns his head to the man, then lets it
// go once he's on him (or gives up waiting).
function queueThrow(state, cmd) {
  if (state.throwQueue) return false;
  const chose = state.solid && state.byId[cmd.id] && readsLanes(state) ? lanePressed(state, state.byId[cmd.id], pickThrow(state, state.byId[cmd.id], 1.2 + SHIFT), cmd.throwType, LANE_HOW) : null;
  if (!(state.rpoRun && rpoHoldsEyes(state, cmd))) setEyes(state, { id: cmd.id });
  state.throwQueue = { ...cmd, t0: state.t };
  if (chose) state.throwQueue.laneChose = chose;
  if (state.physics === 2 && state.byId[cmd.id]) {
    // On the frame it will leave, so the planned and the real release agree.
    const wait = Math.max(earliestRelease(state) - state.t, WINDUP, releaseLag(state, state.byId[cmd.id]));
    state.throwQueue.releaseT = state.t + Math.ceil(wait / DT - 1e-6) * DT;
    if (state.rpoRun) rpoHolds(state, state.throwQueue);
    else fakeHolds(state, state.throwQueue);
  }
  if (state.screen && state.screen.men && state.screen.men[cmd.id] && !screenSafe(state, cmd.id, state.t)) state.throwQueue.late = latePlanFor(state, cmd.id);
  if (state.free) pressThrow(state);
  return true;
}

function releaseQueuedThrow(state) {
  if (state.solid && (state.throwQueue || state.reaches.length)) windUpBody(state);
  const q = state.throwQueue;
  if (!q) return;
  if (state.phase !== "live" || state.ball.state !== "held" || crossedLine(state)) return (state.throwQueue = null);
  // Pressed before he can let it go: hold the press and throw the first moment he can.
  if (state.rpoRun) rpoTurns(state, q, setEyes);
  if (state.rpoRun && rpoHolds(state, q)) return;
  if (q.fakeHold && fakeHolds(state, q)) return;
  if (state.t < earliestRelease(state)) return;
  // The shovel option: he rides the mesh and flips it when the end has committed.
  if (state.drop.shovel && state.t < state.drop.shovel) return;
  const r = state.byId[q.id];
  const want = atan2(r.y - state.qb.y, r.x - state.qb.x);
  if (!q.fakeHold && Math.abs(angleDiff(state.qbEyes.angle, want)) > 0.25 && state.t - (state.rpoRun ? rpoTurnFrom(state, q) : q.t0) < 0.6) {
    if (q.releaseT !== undefined) q.releaseT = Math.max(q.releaseT, state.t + DT);
    return;
  }
  if (q.releaseT !== undefined) {
    if (state.t < q.releaseT - 1e-6) return;
    q.releaseT = state.t;
    q.windT = Math.max(q.t0, state.t - WINDUP);
  }
  state.throwQueue = null;
  // His back foot is down before his body has settled at the top.
  const planted = state.platform === "dropping" && !state.free && !!state.clock && state.t >= state.clock.setAt;
  if (planted) state.platform = "set";
  if (q.laneChose && q.laneChose.shut) state.laneShut = q.id;
  if (!throwTo(state, { ...q, commandT: q.t0 }) && planted) state.platform = "dropping";
  if (state.laneShut) delete state.laneShut;
}

function updateEyes(state, dt) {
  const qb = state.qb;
  // setup.playerEyes (off by default): the player moves his eyes after the
  // snap with `look`; the engine doesn't work the progression for him.
  if (state.auto && !state.setup.playerEyes && state.phase === "live" && !state.throwQueue && !state.qbRunner) {
    const id = progressionTarget(state);
    if (id && (!state.qbEyes || state.qbEyes.id !== id)) setEyes(state, { id });
  }
  const eyes = state.qbEyes;
  if (!eyes) return;
  if (eyes.id && eyes.follow) {
    const p = state.byId[eyes.id];
    if (p) {
      eyes.x = p.x;
      eyes.y = p.y;
      if (state.playAction) fakeEyes(state, eyes, p);
    }
  }
  if (eyes.fallback || !Number.isFinite(eyes.x) || !Number.isFinite(eyes.y)) {
    eyes.fallback = true;
    // Nobody to read (a called run): to the mesh until the handoff, then the
    // ball carrier, else downfield.
    const rb = state.byRole.rb;
    const to = rb && takingHandoff(state, rb) ? meshPoint(state) : state.run && rb ? rb : { x: qb.x, y: qb.y + 10 };
    eyes.x = to.x;
    eyes.y = to.y;
    eyes.follow = false;
  }
  if (!Number.isFinite(eyes.angle)) eyes.angle = Math.PI / 2;
  const want = atan2(eyes.y - qb.y, eyes.x - qb.x);
  const d = angleDiff(eyes.angle, want);
  const maxStep = state.knobs.eyeSpeed * dt;
  eyes.angle += clamp(d, -maxStep, maxStep);
  if (Math.abs(d) < 0.2) eyes.stare += dt;
  else eyes.stare = Math.max(0, eyes.stare - dt * 2);
  qb.faceTarget = state.qbRunner ? null : { x: eyes.x, y: eyes.y };
  if (state.free) freeFace(state, dt);
}

// A receiver never runs out of the field: heading at a sideline faster than
// he can stop inside it, a vertical turns up inside it while a lateral route
// throttles down at SIDELINE_OUTLET and works back toward the QB as a late
// outlet; heading at the end line, he settles in front of it.
const INSIDE = 0.6; // yards inside a line he keeps
const END_LINE_SETTLE = 1.8; // yards inside the back of the end zone where routes settle
const SIDELINE_OUTLET_PACE = 0.35;
const SIDELINE_OUTLET_BACK = 1.5;
function wantsClockStop(state) {
  if (state.stopClock) return true;
  const c = state.clockCtx;
  return !!(c && c.series && needsClockStop(c.series, c.goal));
}
function sidelineEdge(state) {
  return wantsClockStop(state) ? SIDELINE_PAINT : SIDELINE_OUTLET;
}
export function outOfBounds(p) {
  return p.x < 0 || p.x > FIELD_WIDTH || p.y > END_LINE_OPP;
}
function sidelineOutletTarget(state, x, y) {
  const yMin = Math.min(state.los + 1, END_LINE_OPP - 1.8);
  const ax = clamp(x, SIDELINE_OUTLET, FIELD_WIDTH - SIDELINE_OUTLET);
  const ay = Math.min(y, END_LINE_OPP - 1.8);
  const dx = state.qb.x - ax;
  const dy = state.qb.y - ay;
  const dist = hypot(dx, dy) || 1;
  const pull = Math.min(SIDELINE_OUTLET_BACK, Math.max(0, dist - 4));
  return {
    x: clamp(ax + (dx / dist) * pull, SIDELINE_OUTLET, FIELD_WIDTH - SIDELINE_OUTLET),
    y: clamp(ay + (dy / dist) * pull, yMin, END_LINE_OPP - 1.8),
  };
}
function sidelineWall(state, r, x, y, ux, uy) {
  if (!r.route || r.route.vertical || r.route.block || r.route.stalk) return null;
  const edge = sidelineEdge(state);
  const yMin = Math.min(state.los + 1, END_LINE_OPP - 1.8);
  if (ux < -0.15) {
    const t = Math.max(0, (x - edge) / -ux);
    return { x: edge, y: clamp(y + uy * t, yMin, END_LINE_OPP - 1.8) };
  }
  if (ux > 0.15) {
    const t = Math.max(0, (FIELD_WIDTH - edge - x) / ux);
    return { x: FIELD_WIDTH - edge, y: clamp(y + uy * t, yMin, END_LINE_OPP - 1.8) };
  }
  return null;
}
function sidelineBrakeWall(state, r, x, y, ux, uy, v) {
  const wall = sidelineWall(state, r, x, y, ux, uy);
  if (!wall) return null;
  const edge = sidelineEdge(state);
  const d = hypot(wall.x - x, wall.y - y);
  const aBrake = r.attrs.decel * 0.75;
  const brakeDist = (v * v) / (2 * aBrake) + 0.35;
  return d <= brakeDist || x <= edge + 0.25 || x >= FIELD_WIDTH - edge - 0.25 ? wall : null;
}
function stepSidelineOutlet(state, r, dt) {
  const sl = r.route && r.route.sideline;
  if (!sl) return false;
  if (sl.phase === "brake") {
    r.faceTarget = null;
    steer(r, sl.x, sl.y, dt, { arrive: true, speedFrac: r.route.pace || 1, brakeScale: 0.75 });
    const d = hypot(sl.x - r.x, sl.y - r.y);
    const intoWall = sl.x < FIELD_WIDTH / 2 ? -r.vx : r.vx;
    if (d < 0.25 || (Math.abs(r.x - sl.x) < 0.5 && intoWall < 0.4)) {
      if (wantsClockStop(state)) {
        r.status = "settled";
        r.settleX = r.x;
        r.route.sideline = null;
        r.faceTarget = { x: state.qb.x, y: state.qb.y };
      } else {
        const back = sidelineOutletTarget(state, r.x, r.y);
        r.route.sideline = { phase: "back", x: back.x, y: back.y };
      }
    }
    return true;
  }
  r.faceTarget = { x: state.qb.x, y: state.qb.y };
  steer(r, sl.x, sl.y, dt, { arrive: true, speedFrac: SIDELINE_OUTLET_PACE, brakeScale: 0.75 });
  if (hypot(sl.x - r.x, sl.y - r.y) < 0.25) {
    r.status = "settled";
    r.settleX = r.x;
    r.route.sideline = null;
  }
  return true;
}
function keepInside(state, r, dt) {
  // Turning, he sheds speed across the field at about his acceleration.
  const room = (v) => (v * v) / (2 * r.attrs.accel) + INSIDE;
  if (r.vy > 0.5 && END_LINE_OPP - r.y < (r.vy * r.vy) / (2 * r.attrs.decel) + END_LINE_SETTLE) {
    r.status = "settled";
    r.settleX = r.x;
    if (r.route) r.route.sideline = null;
    brake(r, dt);
    return true;
  }
  if (r.route && r.route.sideline) return stepSidelineOutlet(state, r, dt);
  if (r.route && !r.route.vertical && !r.route.block && !r.route.stalk && Math.abs(r.vx) > 0.5) {
    const sp = speedOf(r);
    const wall = sp > 0.5 ? sidelineBrakeWall(state, r, r.x, r.y, r.vx / sp, r.vy / sp, sp) : null;
    if (wall) {
      r.route.sideline = { phase: "brake", x: wall.x, y: wall.y };
      return stepSidelineOutlet(state, r, dt);
    }
  }
  const edge = r.vx < -0.5 ? r.x : r.vx > 0.5 ? FIELD_WIDTH - r.x : Infinity;
  if (edge < room(Math.abs(r.vx))) {
    r.faceTarget = null;
    steer(r, clamp(r.x, INSIDE + 0.6, FIELD_WIDTH - INSIDE - 0.6), Math.min(r.y + 6, END_LINE_OPP - 2), dt, { arrive: false });
    return true;
  }
  return false;
}

function receiverStep(state, r, dt) {
  if (state.physics !== 2) return receiverMove(state, r, dt);
  if (state.rpoRun && rpoBackStep(state, r, dt)) return;
  const run = r.route && r.route.run;
  if (state.playAction && fakeStep(state, r, dt)) return run && trackBreaks(r, state.t);
  if (run && !run.left) {
    if (state.solid) feelPush(r, state.t, dt);
    trackBreaks(r, state.t);
    receiverMove(state, r, dt);
    if (state.solid && !run.left) markStep(r, state.t, dt);
    return;
  }
  if (state.phase === "air" && state.ball.targetId === r.id && !state.ball.throwaway) meetSpot(state, r);
  if (screenLegs(state, r, dt)) return;
  // Screens, stalk blocks and the scramble drill keep the legs they were built on.
  const now = lendLegs(r);
  receiverMove(state, r, dt);
  returnLegs(r, now);
}

function leaveRoute(state, r) {
  if (r.route.run.left) return;
  r.route.run.left = true;
  dropBreaks(r, state.t);
}

// One step on the measured route runner (route-run.js).
function runRoute(state, r, dt) {
  const route = r.route;
  const run = route.run;
  if (state.t < r.startAt) {
    if (r.status === "check") r.faceTarget = { x: r.x, y: r.y + 5 };
    runStep(r, state.t, dt);
    return;
  }
  if (r.status === "check") r.status = "route";
  r.faceTarget = null;
  const L = run.legs[run.k];
  const wp = route.pts[L.i];
  if (wp.window && run.sits) {
    pickWindow(state, r);
  } else if (L.end === "sit" && !route.windowPicked && !run.thrown && hypot(L.bx - r.x, L.by - r.y) < WINDOW_LOOK + 2 && !windowHere(state, { x: L.bx, y: L.by })) {
    // A defender sits in his window: he carries on through it.
    if (!nextWindow(state, r)) runOn(r, state);
  }
  const res = runStep(r, state.t, dt);
  if (run.wall && (!route.sideline || route.sideline.phase !== run.wall)) {
    const W = run.legs[run.k];
    route.sideline = { phase: run.wall, x: W.bx, y: W.by };
    if (run.wall === "back") r.faceTarget = { x: state.qb.x, y: state.qb.y };
  } else if (run.wall === "back") r.faceTarget = { x: state.qb.x, y: state.qb.y };
  if (res === "run" || res === "wait") return;
  if (res === "sit" && !route.windowPicked && !windowHere(state, r)) {
    if (!nextWindow(state, r)) runOn(r, state);
    runStep(r, state.t, dt);
    return;
  }
  route.sideline = null;
  r.status = "settled";
  r.settleX = r.x;
  settleBreak(r, state.t);
  brake(r, dt);
}

function receiverMove(state, r, dt) {
  contactStep(state, r);
  if (r.screenBlock && state.t >= 0.3) {
    if (r.route && r.route.run) leaveRoute(state, r);
    return; // blocking for the screen
  }
  if (state.throwQueue && state.throwQueue.late && inLate(state, r.id)) return;
  const run = r.route && r.route.run;
  if (state.phase === "air" && state.ball.targetId === r.id && !state.ball.throwaway) {
    if (r.status === "check") r.status = "route";
    if (run && !run.left) {
      const b = state.ball;
      const to = meetSpot(state, r);
      const bx = clamp(to.x, 0.4, FIELD_WIDTH - 0.4);
      const by = Math.min(to.y, END_LINE_OPP - 0.4);
      if (runThrough(state, r, bx, by, dt)) return;
      if (run.chase.done && r.status !== "settled") {
        r.status = "settled";
        r.settleX = r.x;
        r.route.sideline = null;
        settleBreak(r, state.t);
      }
      if (meetBall(state, r, bx, by, dt)) return;
    } else if (state.t - state.ball.releaseT > 0.12) {
      // Adjust to the ball: get to the catch point when it gets there, staying inside the field.
      const b = state.ball;
      const remain = Math.max(0.05, b.T - (state.t - b.releaseT));
      const to = meetSpot(state, r);
      const bx = clamp(to.x, 0.4, FIELD_WIDTH - 0.4);
      const by = Math.min(to.y, END_LINE_OPP - 0.4);
      const dx = bx - r.x;
      const dy = by - r.y;
      const need = hypot(dx, dy) / remain;
      r.faceTarget = null;
      if (need > r.attrs.speed * 1.05) steer(r, bx, by, dt, { arrive: false });
      else steer(r, bx, by, dt, { arrive: true, brakeScale: 0.75 });
      return;
    }
  }
  if (r.status === "blocking") return;
  if (r.route && r.route.legal && screenManStep(state, r, dt)) return;
  if (run && !run.left) {
    if (state.scramble && state.t - state.scramble.t0 > 0.3) {
      leaveRoute(state, r);
      const now = lendLegs(r);
      receiverMove(state, r, dt);
      returnLegs(r, now);
      return;
    }
    if (r.status !== "settled") return runRoute(state, r, dt);
  } else if (state.free && state.scramble && state.t - state.scramble.t0 > 0.3 && r.route && !r.route.block && freeReceiver(state, r, dt)) return;
  if (state.scramble && state.t - state.scramble.t0 > 0.3 && r.route && !r.route.block && r.route.sideline) r.route.sideline = null;
  if (!(run && !run.left) && keepInside(state, r, dt)) return;
  const route = r.route;
  if (state.scramble && state.t - state.scramble.t0 > 0.3 && !route.block) {
    const tgt = (state.free && freeDrillTarget(state, r)) || (state.solid ? drillSpot(state, r, true) : scrambleTarget(r, state.qb, state.los, state.scramble.dir));
    r.faceTarget = null;
    steer(r, tgt.x, tgt.y, dt, { arrive: true, speedFrac: 0.9 });
    r.status = "route";
    return;
  }
  if (state.t < route.delay + r.releaseDelay) {
    if (r.status === "check") {
      // Check-release: help in protection, then leak out.
      steer(r, r.x, r.y, dt);
      r.faceTarget = { x: r.x, y: r.y + 5 };
    } else brake(r, dt);
    return;
  }
  if (r.status === "check") r.status = "route";
  if (r.status === "settled") {
    // Sit in the window: slide away from the nearest underneath defender.
    let near = null;
    let nd = 4;
    for (const d of state.defense) {
      if (d.rush) continue;
      const dist = hypot(d.x - r.x, d.y - r.y);
      if (dist < nd) {
        nd = dist;
        near = d;
      }
    }
    r.faceTarget = { x: state.qb.x, y: state.qb.y };
    if (wantsClockStop(state) && Math.min(r.x, FIELD_WIDTH - r.x) <= SIDELINE_OUTLET + 0.5) {
      brake(r, dt);
      return;
    }
    const lo = Math.max(r.settleX - 2, Math.min(r.settleX, SIDELINE_OUTLET));
    const hi = Math.min(r.settleX + 2, Math.max(r.settleX, FIELD_WIDTH - SIDELINE_OUTLET));
    if (run && !run.left) {
      if (near && nd < 3) settleSlide(r, clamp(r.x + Math.sign(r.x - near.x) * 1.5, lo, hi), dt, state);
      else brake(r, dt);
    } else if (near && nd < 3) steer(r, clamp(r.x + Math.sign(r.x - near.x) * 1.5, lo, hi), r.y, dt, { speedFrac: 0.4 });
    else brake(r, dt);
    return;
  }
  const pts = route.pts;
  if (route.idx >= pts.length) {
    const a = pts[pts.length - 2] || { x: r.home.x, y: r.home.y };
    const b = pts[pts.length - 1];
    if (!b) return brake(r, dt);
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const l = hypot(dx, dy) || 1;
    let ux = dx / l;
    let uy = dy / l;
    const wall = sidelineBrakeWall(state, r, r.x, r.y, ux, uy, speedOf(r));
    if (wall) {
      route.sideline = { phase: "brake", x: wall.x, y: wall.y };
      return stepSidelineOutlet(state, r, dt);
    }
    if ((r.x < 2 && ux < 0) || (r.x > FIELD_WIDTH - 2 && ux > 0)) ux = 0;
    if (r.y > END_LINE_OPP - 1.8 && uy > 0) {
      // Out of room at the back of the end zone: settle and work for the ball.
      r.status = "settled";
      r.settleX = r.x;
      return brake(r, dt);
    }
    moveDir(r, ux, uy || (ux === 0 ? 1 : 0), route.pace || 1, dt);
    return;
  }
  let wp = pts[route.idx];
  const zoneCoverage = zoneFor(state, r);
  if (wp.window && zoneCoverage && !route.windowPicked && hypot(wp.x - r.x, wp.y - r.y) < WINDOW_LOOK) wp = pts[route.idx] = findWindow(state, r, wp, route);
  if (!wp.stop) {
    const edge = sidelineEdge(state);
    const canOutlet = (route.idx === pts.length - 1 && !(wp.settleVsZone && zoneCoverage)) || wp.x <= edge + 0.1 || wp.x >= FIELD_WIDTH - edge - 0.1;
    if (canOutlet) {
      const l0 = hypot(wp.x - r.x, wp.y - r.y) || 1;
      const wall = sidelineBrakeWall(state, r, r.x, r.y, (wp.x - r.x) / l0, (wp.y - r.y) / l0, speedOf(r));
      if (wall) {
        route.sideline = { phase: "brake", x: wall.x, y: wall.y };
        return stepSidelineOutlet(state, r, dt);
      }
    }
  }
  // Into a break that comes back (hitch, curl, comeback) he sinks his hips
  // and slows at the top of the stem instead of running through it.
  // A sharp cut (a turn of more than 45 degrees, or a break back to a stop)
  // he plants for: he slows into it instead of drifting wide at full speed.
  const next = pts[route.idx + 1];
  const prev = route.idx > 0 ? pts[route.idx - 1] : r.home;
  const turn = next && prev ? Math.abs(angleDiff(atan2(wp.y - prev.y, wp.x - prev.x), atan2(next.y - wp.y, next.x - wp.x))) : 0;
  const sink = !!(next && ((next.stop && next.y < wp.y) || turn > Math.PI / 4));
  // Crossers throttle through the zones rather than running flat out.
  // Into his stop he plans to stop on the spot, not slide a yard past it.
  steer(r, wp.x, wp.y, dt, { arrive: wp.stop || sink || (wp.settleVsZone && zoneCoverage), speedFrac: route.pace || 1, brakeScale: wp.stop ? 0.75 : 1 });
  const dist = hypot(wp.x - r.x, wp.y - r.y);
  // Ran past his landmark on a sharp cut: he makes the cut there instead of
  // circling back to it.
  const passed = !wp.stop && dist < 1.8 && route.wpIdx === route.idx && dist > route.wpDist + 1e-4;
  route.wpIdx = route.idx;
  route.wpDist = dist;
  if (dist < (wp.stop ? 0.35 : 0.8) || passed) {
    if (wp.stop || (wp.settleVsZone && zoneCoverage && (windowHere(state, r) || route.windowPicked))) {
      r.status = "settled";
      r.settleX = r.x;
    } else route.idx += 1;
  }
}

// A back's angle against zone: coming to his spot, he reads the underneath
// defenders and works to the widest window near it (where they'll be, not
// where they are), and sits there.
const WINDOW_LOOK = 3.5; // yards from his spot when he reads it
const WINDOW_RANGE = 6; // yards either side of his spot he'll work to
function findWindow(state, r, wp, route) {
  route.windowPicked = true;
  const under = state.defense.filter((d) => (!d.rush || d.rush.phase === "dropped") && d.y - state.los < 12);
  const ahead = under.map((d) => ({ x: d.x + d.vx * 0.5, y: d.y + d.vy * 0.5 }));
  const gap = (x, y) => Math.min(99, ...ahead.map((d) => hypot(d.x - x, d.y - y)));
  if (gap(wp.x, wp.y) >= 3) return wp;
  let best = { x: wp.x, y: wp.y, g: gap(wp.x, wp.y) };
  for (let dx = -WINDOW_RANGE; dx <= WINDOW_RANGE; dx += 0.5) {
    const x = route.run ? clamp(wp.x + dx, Math.min(wp.x, state.ballX - 9), Math.max(wp.x, state.ballX + 9)) : clamp(wp.x + dx, state.ballX - 9, state.ballX + 9);
    const g = gap(x, wp.y) - Math.abs(dx) * 0.05;
    if (g > best.g + 0.1) best = { x, y: wp.y, g };
  }
  return { ...wp, x: best.x, y: best.y };
}

// Whether he's running his route against zone: no man on him in a zone call.
function zoneFor(state, r) {
  return !COVERAGES[state.coverageKey].family.match(/C0|C1/) && !state.defense.some((d) => d.ai.assign.targetId === r.id);
}

function windowHere(state, r) {
  for (const d of state.defense) {
    if (d.rush) continue;
    if (hypot(d.x - r.x, d.y - r.y) < 2.2) return false;
  }
  return true;
}

// Run blocking for any ball carrier: a teammate who gets within a yard of a
// pursuing defender ties him up for a moment.
// ---------- screens ----------

// A screen sets up a convoy: the three linemen on the screen side sell pass
// protection, let their rushers go, and release to a wall in front of the
// catch; the receivers on stalk routes block the men over them. After the
// catch every screen blocker takes a different defender, the most dangerous
// one to the carrier, closes on him and engages.
const SCREEN_RELEASE = 1.0;
// How far an engaged screen blocker stands from his man (as in pass pro).
const SCREEN_CONTACT = 0.9;

// When the defense around a bubble reads it, at the engine's run read (s).
const BUBBLE_READ = 0.5;
// Who comes for it: defenders off the line this close to the receiver and the line (yd).
const BUBBLE_RALLY = { side: 12, depth: 9 };

// The bubble's defenders come for the receiver once they have read it.
function rallyToBubble(state, d, dt) {
  const sc = state.screen;
  if (sc && sc.option) return rallyToOption(state, d, dt);
  if (sc && sc.kind && state.phase === "air") return triggerOn(state, d, dt);
  if (sc && sc.cap && sniffOut(state, d, dt)) return true;
  if (!sc || sc.bubbleReadAt == null || state.ball.state !== "held" || state.phase !== "live" || state.t < sc.bubbleReadAt) return false;
  if (d.rush || d.blockedUntil > state.t) return false;
  const r = state.byId[sc.targetId];
  if (!r || Math.abs(d.x - r.x) > BUBBLE_RALLY.side || d.y - state.los > BUBBLE_RALLY.depth) return false;
  // Downhill to meet him: where he'll be in a moment, at the line or just behind it.
  if (sc.kind) rallyTo(state, d, r, dt);
  else steer(d, r.x + r.vx * 0.35, Math.max(r.y + r.vy * 0.35, state.los - 0.5), dt, { arrive: false });
  d.faceTarget = { x: r.x, y: r.y };
  return true;
}

// Defenders around an option's bubble come downhill for it once it's thrown.
function rallyToOption(state, d, dt) {
  const sc = state.screen;
  const ti = state.throwInfo;
  if (state.phase !== "air" || !ti || ti.targetId !== sc.targetId || !sc.rules.bubble) return false;
  if (state.rpoRun) {
    if (d.rush || d.blockedUntil > state.t || !rpoRallies(state, d)) return false;
  } else {
    if (state.t < ti.t + SCREEN.optionRally) return false;
    if (d.rush || d.blockedUntil > state.t || (d.ai.rpoBite && state.t < state.drop.mesh + 0.35)) return false;
  }
  const at = state.ball.target;
  if (at.y > state.los || Math.abs(d.x - at.x) > BUBBLE_RALLY.side || d.y - state.los > BUBBLE_RALLY.depth) return false;
  if (state.rpoRun) rpoRally(state, d, at.x + sc.side, state.los + 0.5, dt);
  else steer(d, at.x + sc.side, state.los + 0.5, dt, { arrive: false });
  d.faceTarget = { x: at.x, y: at.y };
  return true;
}

function screenEngage(state, b, d) {
  const manDb = b.pos === "WR" && d.ai && d.ai.assign && d.ai.assign.t === "man";
  if (state.screen.kind && !mayTake(state, b, d)) return false;
  if (!state.rng.chance(screenOdds(state, b, manDb, d))) return false;
  // A block made before the ball is out can't be sustained while the
  // quarterback holds it: it's timed to the catch.
  d.blockedUntil = state.t + screenHold(b, manDb, state.rng.next(), state.ball.state === "held");
  b.screenBlock.engaged = d.id;
  noteBlock(state, b, d);
  return true;
}

function setupScreen(state) {
  const c = state.playDef || CONCEPTS[state.concept];
  state.screen = null;
  if (!c || c.family !== "screen" || !state.reads.length) return;
  const target = state.byId[state.reads[0].id];
  if (!target || !target.route) return;
  const end = target.route.pts[target.route.pts.length - 1];
  const side = Math.sign((end ? end.x : target.x) - state.ballX) || Math.sign(target.x - state.ballX) || 1;
  // A perimeter screen (bubble) is thrown before a lineman could get there.
  const ol = target.routeKey === "bubble" && c.olRelease !== true ? [] : state.offense.filter((p) => p.pos === "OL").sort((a, b) => (b.x - a.x) * side).slice(0, 3);
  const stalk = state.offense.filter((p) => p.route && p.route.stalk);
  for (const p of [...ol, ...stalk]) p.screenBlock = { engaged: null, released: p.pos !== "OL" };
  // The defense plays a screen by how much run it expects: who reads it, and
  // how soon the second level breaks on it.
  const read = screenRead(state.runCred);
  for (const d of state.defense) {
    d.ai.react *= read.react;
    d.ai.ballReact *= read.react;
  }
  state.screen = { side, targetId: target.id, ol: ol.map((p) => p.id), stalk: stalk.map((p) => p.id), rushersRead: read.rushersRead };
  // A bubble shows itself as the receiver bubbles back: the defenders around
  // it read it and come downhill before the throw, sooner the more run they
  // expect (screenRead).
  if (target.routeKey === "bubble") state.screen.bubbleReadAt = BUBBLE_READ * read.react;
  startScreenPlay(state, target);
  planQuick(state);
  if (screenRulesOn(state) && calledScreenMan(target.route.key)) startScreenRules(state, target);
}

// setup.screenRules on a play with a screen in it that isn't a called screen
// (screen-rules.js `screenOption`). The line stays in, the defense plays its
// call and nobody blocks for him until the ball goes to him, so the give,
// the keep and the other throws go on as before.
function setupOptionScreen(state, option) {
  const out = (ids) => ids.map((id) => state.byId[id]).filter((p) => p && p.route && !p.jetSnap && p.status !== "blocking");
  const men = out(option.men);
  if (!men.length) return;
  const sc = { side: 1, targetId: men[0].id, ol: [], stalk: [], rushersRead: 0, option: true, joins: [], men: {} };
  state.screen = sc;
  for (const target of [...men, ...out(option.spare)]) {
    const end = target.route.pts[target.route.pts.length - 1];
    const side = Math.sign(end.x - target.x) || Math.sign(target.x - state.ballX) || 1;
    const R = startScreenRules(state, target, side, !men.includes(target));
    rpoScreenTimes(state, R);
    // Who turns to block once the ball goes to him: the play's own blockers,
    // spare screen men and the other receivers near him on that side.
    R.joins = state.receivers.filter((p) => p.id !== target.id && p.route && !p.route.block && p.status !== "blocking" && (option.blocks.includes(p.id) || option.spare.includes(p.id) || ((p.x - state.ballX) * side > 0 && hypot(p.x - end.x, p.y - end.y) <= SCREEN.joinReach))).map((p) => p.id);
  }
  aimOptionScreen(state, sc.targetId);
}

// The throw goes to `id`: when he is one of the option's screen men, the
// screen is his.
function aimOptionScreen(state, id) {
  const sc = state.screen;
  const R = sc.men[id];
  if (!R) return false;
  Object.assign(sc, { side: R.side, targetId: id, joins: R.joins, rules: R });
  return true;
}

// Seconds before a throw to `r` pressed now leaves his hand.
function releaseLag(state, r) {
  if (!state.auto || !state.qbEyes || !Number.isFinite(state.qbEyes.angle)) return 0;
  const off = Math.abs(angleDiff(state.qbEyes.angle, atan2(r.y - state.qb.y, r.x - state.qb.x)));
  const lag = clamp((off - 0.25) / state.knobs.eyeSpeed, 0, 0.6) + DT;
  return state.physics === 2 ? Math.max(WINDUP, lag - DT) : lag;
}

// Who blocks whom if a late throw to `id` is pressed now: { id, t, at, due, blocks }.
function latePlan(state, id, lag = releaseLag(state, state.byId[id])) {
  const sc = state.screen;
  const r = state.byId[id];
  const type = state.pressure.level === "hurried" ? "bullet" : autoThrowType(state, r);
  let at = leadPoint(state, r, type);
  if (lag > 0) {
    const ahead = predictRoute(r, lag, state);
    const was = predictRoute(r, 0.5, state, { thrown: true });
    const then = predictRoute({ ...r, x: ahead.x, y: ahead.y }, 0.5, state, { thrown: true });
    at = { x: at.x + then.x - was.x, y: at.y + then.y - was.y };
  }
  const d = hypot(at.x - state.qb.x, at.y - state.qb.y);
  const T = lag + Math.max(0.18, d / throwSpeed(type, d, leadArm(state, r, at, type)));
  const blocks = lateBlocks(state, sc.men[id], at, T, sc.plan && sc.plan.id === id ? sc.plan.blocks : []);
  return { id, t: state.t, at, due: state.t + T, blocks };
}

const latePlanFor = (state, id) => (state.screen.plan && state.screen.plan.id === id && state.screen.plan.t === state.t ? state.screen.plan : latePlan(state, id));

// `after`: he turns to block only once the ball is caught.
function joinAs(state, id, after = false) {
  const p = state.byId[id];
  if (p.status === "blocking" || p.screenBlock || id === state.carrier) return;
  // (`from`: when he turned to block, for pictures of the play.)
  p.screenBlock = { engaged: null, released: true, from: state.t, ...(after ? { after: true } : null) };
  if (p.route && p.route.run) leaveRoute(state, p);
  p.faceTarget = null;
  p.status = "route";
  state.screen.stalk.push(id);
}

function joinOptionScreen(state, targetId, late) {
  if (!aimOptionScreen(state, targetId)) return;
  const sc = state.screen;
  sc.plan = null;
  if (sc.rules.safe) {
    for (const id of sc.joins) joinAs(state, id);
    return;
  }
  sc.late = late || latePlan(state, targetId, 0);
  for (const c of sc.late.blocks) joinAs(state, c.by);
}

// The late throw is caught: each block made in the air holds or doesn't,
// and the rest turn to block.
function endLate(state, caught) {
  const sc = state.screen;
  sc.late = null;
  for (const id of sc.stalk) {
    const b = state.byId[id];
    const d = b.screenBlock.engaged && state.byId[b.screenBlock.engaged];
    b.faceTarget = null;
    if (!d) continue;
    b.screenBlock.engaged = null;
    d.blockedUntil = 0;
    if (caught && !screenEngage(state, b, d)) b.screenBlock.missedAt = state.t;
  }
  if (caught) for (const id of sc.joins) joinAs(state, id, true);
}

function screenStep(state, carrier, dt) {
  const sc = state.screen;
  if (sc.men && !carrier) {
    const late = lateNow(state);
    if (late) return lateStep(state, late, dt, SCREEN_CONTACT);
  }
  const focus = carrier || state.byId[sc.targetId];
  const thrown = state.ball.state !== "held";
  const body = !!sc.kind;
  if (body && !carrier) unsquare(state);
  const blockers = [...sc.ol, ...sc.stalk].map((id) => state.byId[id]).filter((b) => b && b.id !== focus.id);
  // The line releases when the ball goes, or when it's time to set the wall.
  for (const b of blockers) {
    if (b.screenBlock.released || b.pos !== "OL") continue;
    if (!thrown && state.t < (body ? sc.releaseAt : SCREEN_RELEASE)) continue;
    b.screenBlock.released = true;
    if (sc.releasedAt == null) {
      // Linemen running downfield are the screen's tell: about half the rushers
      // see it and retrace to the back, more of a front playing run and fewer
      // of one playing pass (defense.js `screenRead`).
      sc.releasedAt = state.t;
      for (const r of state.rushers) if (r.rush && r.rush.phase !== "engaged") r.rush.readsScreen = state.rng.chance(sc.rushersRead);
    }
    const rid = b.block && b.block.rusherId;
    if (rid) {
      const r = state.byId[rid];
      if (r && r.rush && r.rush.blockerId === b.id) {
        r.rush.blockerId = null;
        r.rush.phase = "free";
        if (body) letThrough(state, r);
      }
    }
    b.block = null;
  }
  // Engaged blockers stay on their man, between him and the ball.
  const free = [];
  const taken = new Set();
  for (const b of blockers) {
    const sb = b.screenBlock;
    if (!sb.released || (b.pos !== "OL" && state.t < 0.3)) continue;
    const d = sb.engaged && state.byId[sb.engaged];
    if (d && d.blockedUntil > state.t) {
      taken.add(d.id);
      if (body) {
        holdBlock(state, b, d, focus, dt);
        continue;
      }
      // On him: a body's width from his man, between him and the ball.
      const l = hypot(focus.x - d.x, focus.y - d.y) || 1;
      steer(b, d.x + ((focus.x - d.x) / l) * SCREEN_CONTACT, d.y + ((focus.y - d.y) / l) * SCREEN_CONTACT, dt, { arrive: true });
      continue;
    }
    if (d) sb.last = d.id;
    if (d) offBlock(state, b, d);
    sb.engaged = null;
    free.push(b);
  }
  // Rushers chasing the QB in the backfield are left to run by too.
  const threats = state.defense
    .filter((d) => !taken.has(d.id) && !(d.blockedUntil > state.t) && (!body || carrier || screenThreat(state, d)))
    // The line lets the down linemen run by and blocks the second level.
    .filter((d) => d.pos !== "DL" && d.pos !== "EDGE" && (!d.rush || d.rush.phase === "dropped" || d.y >= focus.y - 1.5))
    .map((d) => ({ d, toBall: hypot(d.x - focus.x, d.y - focus.y) }))
    .filter((t) => t.toBall < 16)
    .sort((a, b) => a.toBall + (a.d.y < focus.y - 2 ? 3 : 0) - (b.toBall + (b.d.y < focus.y - 2 ? 3 : 0)));
  const plan = new Map();
  const shared = body && shareMen(state, free, threats, taken, plan, carrier);
  // A blocker whose block ran out stays on his man while he's still close.
  for (const b of shared ? [] : free) {
    const d = b.screenBlock.last && state.byId[b.screenBlock.last];
    if (d && !taken.has(d.id) && !(d.blockedUntil > state.t) && hypot(d.x - b.x, d.y - b.y) < 2.5 && (!body || (mayTake(state, b, d) && (carrier || screenThreat(state, d))))) {
      taken.add(d.id);
      plan.set(b.id, d);
    }
  }
  if (!shared && (!thrown || (sc.option && !carrier))) {
    // Before the throw a stalk blocker takes the man over him. (On an
    // option, where nobody blocks before the throw, while the ball is in the air.)
    for (const b of free) {
      if (b.pos === "OL" || plan.has(b.id)) continue;
      let best = null;
      let bd = sc.option ? SCREEN.joinTake : 9;
      for (const t of threats) {
        if (taken.has(t.d.id)) continue;
        const dd = hypot(t.d.x - b.x, t.d.y - b.y);
        if (dd < bd) {
          bd = dd;
          best = t.d;
        }
      }
      if (best) {
        taken.add(best.id);
        plan.set(b.id, best);
      }
    }
  }
  // Then the most dangerous men, each to the free blocker who can get
  // between him and the ball soonest.
  for (const t of shared ? [] : threats) {
    if (taken.has(t.d.id)) continue;
    const fit = { x: t.d.x + (focus.x - t.d.x) * 0.3, y: t.d.y + (focus.y - t.d.y) * 0.3 };
    let best = null;
    let bd = Infinity;
    for (const b of free) {
      if (plan.has(b.id) || (b.pos === "OL" && !b.screenBlock.released)) continue;
      const dd = hypot(fit.x - b.x, fit.y - b.y) - (body && carrier ? stickTo(b, t.d) : 0);
      if (dd < bd) {
        bd = dd;
        best = b;
      }
    }
    if (best && bd < 12) {
      taken.add(t.d.id);
      plan.set(best.id, t.d);
    }
  }
  // Convoy: a pursuer who gets to the ball runs into whoever is escorting it.
  if (carrier) {
    for (const t of threats) {
      if (t.toBall > 3 || taken.has(t.d.id)) continue;
      for (const b of free) {
        if (b.screenBlock.engaged || b.screenBlock.missedAt > state.t - 0.6) continue;
        if (hypot(t.d.x - b.x, t.d.y - b.y) > 2.2) continue;
        if (screenEngage(state, b, t.d)) taken.add(t.d.id);
        else {
          b.screenBlock.missedAt = state.t;
          if (shared) missedMan(state, b, t.d);
        }
        break;
      }
    }
  }
  const nearest = threats.find((t) => !taken.has(t.d.id));
  for (const b of free) {
    if (b.screenBlock.engaged) continue;
    const d = plan.get(b.id);
    if (body && b.screenBlock.back && backStep(state, b, d, carrier, dt)) continue;
    if (!d) {
      if (carrier && nearest) {
        // Escort: run with the ball on the side the next man comes from.
        const dx = nearest.d.x - carrier.x;
        const dy = nearest.d.y - carrier.y;
        const l = hypot(dx, dy) || 1;
        if (body) escortTo(state, b, carrier.x + (dx / l) * 1.8, carrier.y + (dy / l) * 1.8, true, dt);
        else steer(b, carrier.x + (dx / l) * 1.8, carrier.y + (dy / l) * 1.8, dt, { arrive: false });
      } else if (body) escortTo(state, b, focus.x + sc.side * 1.5, Math.max(state.los + 1, focus.y + 2), false, dt);
      else steer(b, focus.x + sc.side * 1.5, Math.max(state.los + 1, focus.y + 2), dt, { arrive: true, speedFrac: 0.9 });
      continue;
    }
    if (body) closeOn(state, b, d, focus, carrier, dt);
    else steer(b, d.x + (focus.x - d.x) * 0.3, d.y + (focus.y - d.y) * 0.3, dt, { arrive: false, speedFrac: 0.95 });
    // A blocker in his path gets a body and arms on him.
    if (hypot(d.x - b.x, d.y - b.y) < (body ? screenReach(b) : b.pos === "OL" ? 1.6 : 1.3) && !(b.screenBlock.missedAt > state.t - 0.6)) {
      if (!screenEngage(state, b, d)) {
        b.screenBlock.missedAt = state.t;
        if (shared) missedMan(state, b, d);
      }
    }
  }
  if (body && !carrier) letBy(state, free, dt);
}

function escortBlocks(state, carrier) {
  const blockers = state.offense.filter((p) => p.id !== carrier.id && p.pos !== "QB" && !p.screenBlock && (p.pos !== "OL" || state.runBlocking));
  for (const b of blockers) {
    if (state.rpoRun && rpoSells(state, b)) continue;
    let near = null;
    let nd = 9;
    const own = state.screen && state.screen.space ? trailFor(state, b, carrier, DT) : undefined;
    if (own !== undefined) {
      if (!own) continue;
      near = own;
      nd = hypot(own.x - b.x, own.y - b.y);
    } else {
    for (const d of state.defense) {
      if ((d.rush && d.rush.phase === "engaged") || d.ai.optionRead) continue;
      const toCarrier = hypot(d.x - carrier.x, d.y - carrier.y);
      if (toCarrier > 10) continue;
      const dd = hypot(d.x - b.x, d.y - b.y);
      if (dd < nd) {
        nd = dd;
        near = d;
      }
    }
    if (!near) continue;
    b.escortT = state.t;
    if (b.pos !== "OL" || state.catchKind === "complete") steer(b, near.x + (carrier.x - near.x) * 0.25, near.y + (carrier.y - near.y) * 0.25, DT, { arrive: false, speedFrac: 0.95 });
    }
    const ahead = b.y > carrier.y - 1.5;
    if (ahead && nd < 1.0 && !(near.blockedUntil > state.t) && !(near.shedAt > state.t - 0.8)) {
      if (state.rng.chance(b.pos === "WR" ? 0.3 : 0.45)) near.blockedUntil = state.t + 0.45;
      else near.shedAt = state.t;
    }
  }
}

function defenderStep(state, d, dt) {
  if (d.blockedUntil > state.t) {
    if (state.lateHolds && afterThrowFoe(state, d, dt)) return;
    if (d.heldBy && heldStep(state, d, null, dt)) return;
    // Engaged with a blocker: fighting to get off, barely moving.
    d.vx *= 0.85;
    d.vy *= 0.85;
    return;
  }
  if (d.down > 0) {
    d.down -= dt;
    brake(d, dt);
    return;
  }
  if (state.screen && state.screen.men && inLate(state, d.id)) return;
  if (d.ai.rushConvert && !d.rush) {
    // His man stayed in to block, so he comes. A spare blocker picks him up
    // if there is one; otherwise he's a late rusher nobody has.
    // The man he was covering is looking for him; otherwise the nearest spare.
    const spares = state.blockers.filter((b) => b.block && b.block.help && !b.block.rusherId);
    const mine = spares.find((b) => b.id === d.ai.assign.targetId);
    const spare = mine || spares.reduce((m, b) => (!m || hypot(b.x - d.x, b.y - d.y) < hypot(m.x - d.x, m.y - d.y) ? b : m), null);
    // He comes from depth into a blocker set and waiting for him, so the
    // pickup holds longer than a lineman's block.
    d.rush = { blockerId: spare ? spare.id : null, phase: spare ? "approach" : "free", edge: false, side: d.x < state.ballX ? -1 : 1, engagedT: 0, winT: spare ? Math.max(0.9, 1.9 * state.knobs.rushTime) * ADD_ON_HOLD * blockSkill(state, spare.id) : 0 };
    state.rushers.push(d);
    if (spare) spare.block = { rusherId: d.id, engaged: false };
    else {
      if (state.protection && !state.protection.free.includes(d.id)) state.protection.free.push(d.id);
      state.hotFree = true;
    }
  }
  if (state.rpoRun && rpoDefend(state, d, dt)) return;
  // The shovel option's read end: he chases the back, or sits and squeezes
  // waiting for the quarterback and the shovel.
  if (state.drop.shovel && d.id === state.conflictId && state.phase === "live" && state.ball.state === "held" && state.t < state.drop.shovel + 0.2) {
    const rb = state.byRole.rb;
    if (d.ai.rpoBite && rb) steer(d, rb.x, rb.y, dt, { arrive: false });
    else steer(d, d.x - Math.sign(d.x - state.ballX) * 0.4, state.los - 0.8, dt, { speedFrac: 0.6 });
    d.faceTarget = { x: state.qb.x, y: state.qb.y };
    return;
  }
  if (d.rush) {
    if (state.phase === "air") {
      // Rushers pull up and turn to chase once the ball is gone; one still
      // locked up with a blocker has to shed him first, and then the block
      // is over.
      if (stillBlocked(state, d)) return brake(d, dt);
      if (d.rush.phase === "engaged") {
        d.rush.phase = "free";
        const blocker = d.rush.blockerId ? state.byId[d.rush.blockerId] : null;
        if (blocker && blocker.block) blocker.block.engaged = false;
      }
      // A screen thrown right beside a free blitzer: he turns and chases it.
      const b = state.ball;
      const r = b.targetId ? state.byId[b.targetId] : null;
      if (r && b.target.y < state.los + 2 && d.rush.phase !== "engaged" && hypot(b.target.x - d.x, b.target.y - d.y) < 10) {
        steer(d, b.target.x + r.vx * 0.4, b.target.y + r.vy * 0.4, dt, { arrive: false });
        return;
      }
      steer(d, b.target.x, b.target.y, dt, { speedFrac: 0.6 });
      return;
    }
    if (state.free && freeRush(state, d, dt)) return;
    rushStep(state, d, dt);
    return;
  }
  const recovering = state.optionKeep && state.t - state.scramble.t0 < 1.1;
  if (d.ai.optionRead && state.phase === "live" && (!state.qbRunner || (recovering && d.ai.optionRead === "crash"))) {
    if (d.ai.optionRead === "crash") {
      // Chase the back down the line toward the B-gap.
      steer(d, state.ballX - state.readSide * 2.2, state.los - 3.6, dt, { arrive: false });
      d.faceTarget = null;
    }
    else {
      // Slow-play: stay wide, square, and make the QB decide.
      d.faceTarget = { x: state.qb.x, y: state.qb.y };
      steer(d, state.ballX + state.readSide * 4.6, state.los - 0.3, dt, { speedFrac: 0.6 });
    }
    return;
  }
  if (d.ai.scrape && state.phase === "live" && !state.qbRunner) {
    steer(d, d.ai.scrape.x, d.ai.scrape.y, dt, { arrive: true });
    return;
  }
  if (state.drop.option && state.phase === "live" && !state.qbRunner && (d.pos === "LB" || (d.role === "SS" && d.y - state.los < 9))) {
    // Run fits: the zone flows away from the read side, and the second level
    // flows with it.
    steer(d, state.ballX - state.readSide * 3 + (d.x - state.ballX) * 0.3, state.los + 2.2, dt, { speedFrac: 0.75 });
    d.faceTarget = { x: state.qb.x, y: state.qb.y };
    return;
  }
  if (d.ai.rpoBite && state.t < state.drop.mesh + 0.35) {
    d.faceTarget = { x: state.qb.x, y: state.qb.y };
    steer(d, d.x + (state.ballX - d.x) * 0.15, state.los + 1.4, dt, { speedFrac: 0.8 });
    return;
  }
  if (!(state.free && state.screen && freeRally(state, d)) && rallyToBubble(state, d, dt)) return;
  // Play-action: linebackers step up on the fake before they drop.
  if (d.ai.bite) {
    if (biteStep(state, d, dt)) return;
  } else if (d.ai.paBite && state.t < state.drop.fake + d.ai.biteHold) {
    steer(d, d.x, d.ai.biteY, dt, { speedFrac: 0.5 * d.ai.paBite });
    d.faceTarget = { x: state.qb.x, y: state.qb.y };
    return;
  }
  // Once the QB runs, defenders come for him after a beat of recognition.
  if (state.free && state.phase === "live" && freeCover(state, d, dt, FREE_KIT)) return;
  const flowing = state.drop.option && d.pos === "LB" && !d.ai.scrape;
  if (state.qbRunner && state.phase === "live" && state.t - (state.scramble ? state.scramble.t0 : 0) > (state.rpoRun && state.optionKeep ? rpoChase(state, d) : flowing ? 0.75 : 0.3)) {
    pursue(state, d, state.qb, dt);
    return;
  }
  // The scramble option: once he tucks it they don't wait for him to cross
  // the line. Defenders facing him come up after a beat; a man defender with
  // his back turned needs to be told.
  if (state.tucked && state.phase === "live" && state.t - state.tucked > (d.faceTarget ? 0.5 : 1.2)) {
    pursue(state, d, state.qb, dt);
    return;
  }
  coverageStep(state, d, dt);
  // In the red zone a defender in coverage pulls up inside the end line.
  if (state.los >= 80 && d.vy > 0) d.vy = Math.min(d.vy, Math.sqrt(2 * d.attrs.decel * Math.max(0, END_LINE_OPP - 0.6 - d.y)));
}

const FREE_KIT = { log, coverageStep };

// Take a pursuit angle: run to where the carrier will be, not where he is.
function pursue(state, d, carrier, dt) {
  if (carrier.carry && d.chase && carrier !== state.qb) return chaseStep(state, d, carrier, 0, 0, dt);
  const rx = carrier.x - d.x;
  const ry = carrier.y - d.y;
  const vx = carrier.vx;
  const vy = carrier.vy;
  const body = d.attrs.body === 2;
  // (Chasing the quarterback keeps the legs the scramble was built on.)
  const s = body ? (carrier === state.qb ? oldLegs(d).speed * 0.97 : d.attrs.speed * CONTACT.chase) : d.attrs.speed * 0.97;
  const a = vx * vx + vy * vy - s * s;
  const b = 2 * (rx * vx + ry * vy);
  const c = rx * rx + ry * ry;
  let t = 0;
  if (Math.abs(a) < 1e-6) t = b < 0 ? -c / b : 0;
  else {
    const disc = b * b - 4 * a * c;
    if (disc >= 0) {
      const t1 = (-b - Math.sqrt(disc)) / (2 * a);
      const t2 = (-b + Math.sqrt(disc)) / (2 * a);
      t = Math.min(...[t1, t2].filter((x) => x > 0), 2.5);
      if (!Number.isFinite(t)) t = 1;
    } else t = 1.2;
  }
  t = clamp(t, 0, 2.5);
  d.faceTarget = null;
  if (body && carrier === state.qb && state.optionKeep && keepGather(state, d, dt, carrier.x + vx * t, carrier.y + vy * t, s)) return;
  if (!body) steer(d, carrier.x + vx * t, carrier.y + vy * t, dt, { arrive: false });
  else if (carrier === state.qb) oldSteer(d, carrier.x + vx * t, carrier.y + vy * t, dt, { arrive: false });
  else chaseStep(state, d, carrier, carrier.x + vx * t, carrier.y + vy * t, dt);
}

// One tackle attempt per contact: most land, elusive runners make some miss.
function tackleAttempt(state, carrier, d, dive = false) {
  if (carrier.carry && d.chase) {
    const got = tryTackle(state, carrier, d);
    if (got === 2) log(state, "miss", "Broken tackle!");
    return got === 1;
  }
  if (d.tackleCd && state.t < d.tackleCd) return false;
  d.tackleCd = state.t + 0.7;
  // A dive from a yard-plus away is an arm tackle: it lands less often, and
  // less still from farther out (`dive` is the distance, or true).
  const reach = typeof dive === "number" ? dive : 1.2;
  const base = dive ? clamp(0.5 - Math.max(0, reach - 1.2) * 0.3, 0.3, 0.5) : 0.93;
  const make = clamp(base - carrier.attrs.agility * 0.05 - (speedOf(carrier) > 7 && speedOf(d) < 3 && !(state.rpoRun && carrier === state.qb && keepReaches(state, d)) ? 0.08 : 0), 0.3, 0.96);
  if (state.rng.chance(make)) return true;
  d.down = 0.55;
  if (state.misses && carrier !== state.qb) missed(state, carrier, d);
  log(state, "miss", "Broken tackle!");
  return false;
}

function checkSack(state) {
  if (state.ball.state !== "held") return;
  const qb = state.qb;
  if (state.qbRunner) {
    const hit = state.free ? freeTackler(state, FREE_KIT) : undefined;
    if (hit !== undefined) {
      if (hit && hit.oob) endPlay(state, { kind: "scramble", yards: qb.y - state.los, note: "Ran out of bounds.", oob: true, by: hit.by.id });
      else if (hit) {
        tackleRunner(state, qb, hit.by, true);
        freeStruggle(state);
      }
      return;
    }
    for (const d of state.defense) {
      if (d.down > 0 || (hypot(d.x - qb.x, d.y - qb.y) > 0.9 && !(state.rpoRun && keepReaches(state, d)))) continue;
      if (tackleAttempt(state, qb, d)) {
        tackleRunner(state, qb, d, true);
        if (state.rpoRun && state.optionKeep) keepStruggle(state);
        return;
      }
    }
    return;
  }
  const chaser = state.free ? freeTackler(state) : null;
  for (const r of chaser ? [chaser, ...state.rushers] : state.rushers) {
    if (r.down > 0) continue;
    const d = hypot(r.x - qb.x, r.y - qb.y);
    if (d > 0.85) continue;
    if (state.free && (freeClears(state, r) || freeSlips(state, r, d))) continue;
    if (state.pocket && heldOff(state, r)) continue;
    if (state.throwQueue && fakeBeaten(state) && (releaseQueuedThrow(state), state.ball.state !== "held")) return;
    if (state.qbRunner) {
      tackleRunner(state, qb, r, true);
      return;
    }
    // A moving QB can make the first guy miss.
    const qsp = speedOf(qb);
    if (!r.missed && qsp > (state.free ? freeMissFrom() : 3) && state.rng.chance(state.free ? freeMiss(state, r) : 0.28)) {
      r.missed = true;
      r.down = 0.5;
      if (state.free) freeMissed(state, r);
      log(state, "escape", "Made him miss!");
      continue;
    }
    const eyeAngle = state.qbEyes ? state.qbEyes.angle : Math.PI / 2;
    const fromAngle = atan2(r.y - qb.y, r.x - qb.x);
    const blind = Math.abs(angleDiff(eyeAngle, fromAngle)) > 1.9;
    let fumble = blind && state.rng.chance(0.3);
    const recovered = fumble ? (state.rng.chance(0.5) ? "D" : "O") : null;
    const sacked = {
      kind: "sack",
      yards: Math.min(0, qb.y - state.los),
      by: r.id,
      blind,
      fumble,
      turnover: recovered === "D",
      note: fumble ? `Strip sack from the blind side${recovered === "D" ? ": defense recovers" : ", but you fell on it"}.` : blind ? "Sacked from the blind side." : "Sacked.",
    };
    if (state.physics === 2) beginStruggle(state, qb, r, sacked, true);
    else endPlay(state, sacked);
    if (state.free) freeStruggle(state);
    return;
  }
}

// setup.noPickOnRightRead (off by default; the Daily games turn it on): the
// answer key's read, pressed where the card keeps its worth, is never
// intercepted. Picks come from wrong reads and late throws.
// (Exported for the tests as noPickFor.)
export { rightReadOnTime as noPickFor };
function rightReadOnTime(state) {
  if (!state.setup.noPickOnRightRead) return false;
  // (The answers of the key in force, the man thrown to among them: a key
  // that doesn't fit the play he ran, or has no answer, protects nothing.)
  const an = state.analysis;
  const ti = state.throwInfo;
  if (!ti || ti.throwaway) return false;
  const best = answerReads(state).find((r) => r.id === ti.targetId);
  if (!best) return false;
  // Exactly where the card gives the answer its worth (read-ladder.js): the
  // dice never take away what the grade pays, and protect nothing it doesn't.
  if (state.free) return keepsWorthFree(state, an, best, ti.commandT ?? ti.t, freeGraded(state) && offSchedule(state));
  return keepsWorth(state, an, best, ti.commandT ?? ti.t);
}

// setup.screenRules: a screen pressed while he holds behind the line, or
// anywhere the key still gives that read its worth, never risks a flag.
function screenSafe(state, id, t) {
  if (onTimeScreen(state, id, t)) return true;
  const an = keyFits(state) ? state.analysis : null;
  const rd = an && an.reads.find((x) => x.id === id);
  return !!rd && keepsWorth(state, an, rd, t);
}

// What a throw to the screen man pressed now would risk: { id, risk, zone }
// with zone "legal", "grey" or "clear", or null when there is nothing to judge.
export function screenCue(state) {
  const R = state.screen && state.screen.rules;
  if (!R || state.phase !== "live" || state.ball.state !== "held" || state.qbRunner) return null;
  if (screenSafe(state, R.id, state.t)) return { id: R.id, risk: 0, zone: "legal" };
  if (state.screen.men) {
    const q = state.throwQueue;
    const plan = q && q.late && q.late.id === R.id ? q.late : latePlanFor(state, R.id);
    return { id: R.id, ...lateRisk(state, plan.at, plan.blocks) };
  }
  return { id: R.id, ...screenRiskNow(state, leadPoint(state, state.byId[R.id], autoThrowType(state, state.byId[R.id]))) };
}

function airStep(state, dt) {
  const contest = inFlightContest(state, state.rng);
  if (contest && state.solid) closeContest(state);
  if (contest) {
    if (state.screen && state.screen.rules) judgeScreen(state, false, null);
    if (contest.kind === "int" && state.ballTouch && rightReadOnTime(state)) spillPick(state);
    if (contest.kind === "int" && !rightReadOnTime(state)) {
      const d = state.byId[contest.by];
      startYac(state, d, { kind: "int", by: d.id, sep: 0 });
      log(state, "int", "Picked off in the lane!");
      return;
    }
    // A pick on the right read thrown on time (noPickOnRightRead) is a tip instead.
    endPlay(state, { kind: "incomplete", why: contest.kind === "batted" ? "batted at the line" : contest.kind === "mate" ? "uncatchable" : "tipped", by: contest.by, savedPick: contest.kind === "int" });
    return;
  }
  if (ballStep(state, dt) !== "arrived") return state.solid ? catchBodyStep(state, dt, rightReadOnTime) : undefined;
  const res = state.solid ? arriveCatch(state, state.rng) : resolveCatch(state, state.rng);
  state.catchInfo = res;
  if (state.screen && state.screen.rules) {
    const call = judgeScreen(state, res.kind === "complete", res.rec ? res.rec.id : null);
    if (call && call.flag) log(state, "flag", "Flag down: offensive pass interference.");
  }
  if (res.kind === "complete") {
    const r = res.rec;
    const b = state.ball;
    const leadDot = ((b.target.x - r.x) * r.vx + (b.target.y - r.y) * r.vy) / (speedOf(r) + 0.01);
    // The catch is made at the ball (it was within his reach), and the run
    // after it starts there. Where his body was a step before is kept for a
    // picture that eases him onto the ball instead of jumping.
    state.catchFrom = { id: r.id, x: r.x, y: r.y, t: state.t };
    const body = state.physics === 2;
    if (body) { takeCatch(state, r, res); takeScreen(state, r); }
    else {
      r.x = b.target.x;
      r.y = b.target.y;
    }
    const stopEdge = Math.min(r.x, FIELD_WIDTH - r.x);
    const stepOutCatch = wantsClockStop(state) && r.y < GOAL_OPP - 5 && stopEdge <= SIDELINE_OUTLET + 0.5;
    if (stepOutCatch) {
      const outDir = r.x < FIELD_WIDTH / 2 ? -1 : 1;
      if (!body && r.vx * outDir < 5.0) r.vx = outDir * 5.0;
    } else if (state.screen && state.screen.rules && screenCarry(state, r)) {
      // (Turned upfield with it.)
    } else if (body) {
      // (takeCatch kept what speed that catch keeps.)
    } else if (leadDot < -0.4) {
      r.vx *= 0.35;
      r.vy *= 0.35;
    } else if (Math.abs(r.vx) > 1.5 * Math.abs(r.vy)) {
      // Caught running across the field: he secures it and gathers to turn
      // upfield, and the pursuit closes.
      r.vx *= 0.6;
      r.vy *= 0.6;
    }
    if (res.toeTap || b.target.x < 0.2 || b.target.x > FIELD_WIDTH - 0.2) {
      endPlay(state, { kind: "complete", catcher: r.id, yards: r.y - state.los, oob: true, note: "Toe-tap on the sideline." });
      return;
    }
    startYac(state, r, res);
    return;
  }
  if (res.kind === "int" && !rightReadOnTime(state)) {
    startYac(state, res.def, res);
    return;
  }
  if (res.kind === "int") {
    if (state.solid) savedPick(state);
    endPlay(state, { kind: "incomplete", why: "broken up", by: res.def ? res.def.id : null, savedPick: true });
    return;
  }
  endPlay(state, { kind: res.kind === "pbu" ? "incomplete" : res.kind, why: res.kind === "pbu" ? "broken up" : res.why, by: res.def ? res.def.id : null });
}

function startYac(state, carrier, res) {
  state.phase = "yac";
  state.carrier = carrier.id;
  state.catchPoint = { x: carrier.x, y: carrier.y };
  state.catchKind = res.kind;
  // On a screen the line releases and leads the way.
  const activePlay = state.playDef || CONCEPTS[state.concept];
  if (res.kind === "complete" && activePlay && activePlay.family === "screen") state.runBlocking = true;
  state.ball.state = "carried";
  state.yacStart = state.t;
  if (state.screen && state.screen.late) endLate(state, res.kind === "complete");
  for (const d of state.defense) d.faceTarget = null;
  if (state.physics === 2) {
    for (const r of state.receivers) if (r.brk) dropBreaks(r, state.t);
    if (state.ball.aim && !(state.solid && state.catchWindow !== undefined)) state.catchWindow = windowAround(state, state.ball.aim); // (for the grade)
    for (const p of state.offense) p.faceTarget = null;
    startCarry(state, carrier);
    trackBlocks(state);
    if (state.rpoRun && state.rpoRun.front) lineCaught(state, res.kind === "complete");
    if (state.lateHolds) afterThrowCaught(state, res.kind === "complete");
  }
  log(state, res.kind === "int" ? "int" : "catch", res.kind === "int" ? "Intercepted!" : `Caught by ${carrier.label}.`);
}

function yacStep(state, dt) {
  const c = state.byId[state.carrier];
  const offenseBall = c.side === "O";
  const chasers = offenseBall ? state.defense : state.offense;
  const goalY = offenseBall ? GOAL_OPP + 1 : state.los - 60;
  // Runner: when the offense needs the clock stopped and the ball is caught
  // near the sideline, take the step out of bounds; otherwise head upfield
  // and bend away from pursuers.
  let ux = 0;
  let uy = offenseBall ? 1 : -1;
  const edgeDist = Math.min(c.x, FIELD_WIDTH - c.x);
  if (offenseBall && wantsClockStop(state) && c.y < GOAL_OPP - 5 && edgeDist <= 6.5) {
    ux = c.x < FIELD_WIDTH / 2 ? -1 : 1;
    uy = 0.25;
    if (c.carry) stepOut(c, ux);
  } else {
    for (const d of chasers) {
      const dx = c.x - d.x;
      const dy = c.y - d.y;
      const dist = hypot(dx, dy);
      if (dist > 7 || dist < 0.01) continue;
      // A defender locked up with a blocker is something to run off, not away from.
      const w = (d.blockedUntil > state.t ? 0.3 : 1.6) / (dist * dist);
      ux += (dx / dist) * w;
      uy += (dy / dist) * w * 0.35;
    }
    if (c.x < 2.5) ux = Math.max(ux, 0.2);
    if (c.x > FIELD_WIDTH - 2.5) ux = Math.min(ux, -0.2);
  }
  const body = state.physics === 2;
  const reach = body ? CONTACT.reach : 0.95;
  if (body) { if (!screenCarryStep(state, c, ux, uy, chasers, dt)) carryStep(state, c, ux, uy, chasers, yacBoost(state, c), dt); }
  else moveDir(c, ux, uy, 0.9 * yacBoost(state, c), dt); // carrying the ball costs a step of speed
  for (const d of chasers) {
    if (d.id === c.id) continue;
    if (d.down > 0) {
      if (offenseBall && state.rpoRun && state.rpoRun.front) lineDown(state, d);
      if (body) downStep(state, d, dt);
      else d.down -= dt;
      continue;
    }
    if (offenseBall && state.rpoRun && state.rpoRun.front && lineAfter(state, d, c, dt)) continue;
    if (offenseBall && stillBlocked(state, d)) {
      if (!(state.lateHolds && afterThrowFoe(state, d, dt))) brake(d, dt);
      continue;
    }
    if (d.blockedUntil > state.t) {
      // Engaged with a blocker: he fights toward the ball at a crawl, and
      // gets an arm on a carrier who runs right past him.
      if (!(d.heldBy && heldStep(state, d, c, dt)) && !(state.lateHolds && afterThrowFoe(state, d, dt))) steer(d, c.x, c.y, dt, { arrive: false, speedFrac: 0.3 });
      if (offenseBall && hypot(d.x - c.x, d.y - c.y) < 0.7 && tackleAttempt(state, c, d, 1.2)) return tackleRunner(state, c, d, false);
      continue;
    }
    if (!(body && screenChase(state, d, c, dt)) && !(state.rpoRun && rpoPursue(state, d, c, dt))) pursue(state, d, c, dt);
    const dist = hypot(d.x - c.x, d.y - c.y);
    if (dist < reach && tackleAttempt(state, c, d)) {
      if (offenseBall && wantsClockStop(state) && c.y < GOAL_OPP - 5) {
        const outDir = c.x < FIELD_WIDTH / 2 ? -1 : 1;
        const defOob = d.x < 0 || d.x > FIELD_WIDTH;
        const paintShove = edgeDist <= SIDELINE_PAINT + 0.25 && dist > 0.45 && (c.x - d.x) * outDir > 0.25;
        if (defOob || paintShove) return endPlay(state, { kind: "complete", catcher: c.id, yards: c.y - state.los, oob: true, by: d.id });
      }
      return tackleRunner(state, c, d, false);
    }
    const closing = (c.x - d.x) * (c.vx - d.vx) + (c.y - d.y) * (c.vy - d.vy) < -0.5;
    // A chaser who can't close dives at the legs from up to about two yards.
    if ((body ? (dist >= reach && dist < CONTACT.dive) || c.carry.news : !closing && dist >= reach && dist < 1.9 && speedOf(d) > 5) && tackleAttempt(state, c, d, dist)) return tackleRunner(state, c, d, false);
  }
  if (offenseBall && sidelineShove(state, c)) return endPlay(state, { kind: "complete", catcher: c.id, yards: c.y - state.los, oob: true, by: c.shovedBy });
  if (offenseBall && state.screen) screenStep(state, c, dt);
  if (offenseBall) escortBlocks(state, c);
  if (body && offenseBall) afterCatch(state, c, dt);
  for (const p of offenseBall || (body && escortReturn(state, c, chasers, dt)) ? [] : state.defense) {
    if (p.id === c.id) continue;
    // Teammates escort toward the nearest threat.
    let near = null;
    let nd = 12;
    for (const d of chasers) {
      const dd = hypot(d.x - c.x, d.y - c.y);
      if (dd < nd) {
        nd = dd;
        near = d;
      }
    }
    if (near) steer(p, (near.x + c.x) / 2, (near.y + c.y) / 2, dt, { speedFrac: 0.85 });
  }
  if (offenseBall && c.y >= GOAL_OPP) return endPlay(state, { kind: "complete", catcher: c.id, yards: GOAL_OPP - state.los, td: true });
  if (!offenseBall && c.y <= 0) return endPlay(state, { kind: "int", by: c.id, pick6: true, yards: 0, turnover: true });
  if (c.x < 0 || c.x > FIELD_WIDTH) {
    if (offenseBall) return endPlay(state, { kind: "complete", catcher: c.id, yards: c.y - state.los, oob: true });
    return endPlay(state, { kind: "int", by: c.id, turnover: true, returnTo: c.y });
  }
  if (body && !state.screen) spaceOut(state, c, null, dt);
  if (state.t - state.yacStart > 12) tackleRunner(state, c, null, false);
}

// The sideline is a defender: a carrier along it with a pursuer inside him
// and on him is run out of bounds where he is.
const SIDELINE_SQUEEZE = 3; // yards from the sideline (a runner bends back inside at 2.5)
const SIDELINE_REACH = 2.5; // yards from the pursuer
function sidelineShove(state, c) {
  if (c.carry) {
    const d = forcedOut(state, c);
    if (d) c.shovedBy = d.id;
    return !!d;
  }
  const edge = c.x < SIDELINE_SQUEEZE ? -1 : c.x > FIELD_WIDTH - SIDELINE_SQUEEZE ? 1 : 0;
  if (!edge) return false;
  for (const d of state.defense) {
    if (d.down > 0 || d.blockedUntil > state.t || stillBlocked(state, d)) continue;
    if ((c.x - d.x) * edge <= 0 || hypot(d.x - c.x, d.y - c.y) > SIDELINE_REACH) continue;
    c.shovedBy = d.id;
    return true;
  }
  return false;
}

// How much longer a back or lineman set for an add-on holds him than a
// lineman holds his man (the add-on comes from depth, late).
const ADD_ON_HOLD = 1.6;

// A rusher engaged with a blocker when the ball comes out takes a moment to
// get off the block.
const SHED_AFTER_THROW = 0.7;
function stillBlocked(state, d) {
  if (state.lateHolds && !state.rpoRun) {
    const k = afterThrowKeeps(state, d);
    if (k !== null) return k;
  }
  if (state.rpoRun && state.rpoRun.front) {
    const k = lineKeeps(state, d);
    if (k !== null) return k;
  }
  return !!(d.rush && d.rush.phase === "engaged" && state.ball.releaseT != null && state.t < state.ball.releaseT + SHED_AFTER_THROW);
}

function beginStruggle(state, c, by, end, sack = false) {
  const q = state.throwQueue;
  state.throwQueue = null;
  state.hitch = null;
  if (state.phase === "live") for (const r of state.receivers) if (r.brk) dropBreaks(r, state.t);
  for (const b of state.blocks) if (b.t1 === null) b.t1 = state.t;
  startTackle(state, c, by, end, sack);
  if (q) state.tackle.press = { id: q.id, t0: q.t0 }; // (for the grade: key-clock.js)
}

function tackleRunner(state, c, by, isQb) {
  if (state.physics === 2 && by) {
    if (c.side === "O") beginStruggle(state, c, by, { kind: isQb || c.id === state.qb.id ? "scramble" : "complete", catcher: c.id, yards: c.y - state.los, by: by.id });
    else beginStruggle(state, c, by, { kind: "int", by: c.id, turnover: true, returnTo: c.y });
    return;
  }
  if (c.side === "O") {
    const kind = isQb || c.id === state.qb.id ? "scramble" : "complete";
    endPlay(state, { kind, catcher: c.id, yards: c.y - state.los, by: by ? by.id : null });
  } else {
    endPlay(state, { kind: "int", by: c.id, turnover: true, returnTo: c.y });
  }
}

function endPlay(state, result) {
  if (state.phase === "dead") return;
  if (state.screen && state.screen.rules) result = enforceScreen(state, result);
  state.phase = "dead";
  if (state.solid) endSolid(state);
  if (state.blocks) for (const b of state.blocks) if (b.t1 === null) b.t1 = state.t;
  // Every result carries a real number of yards.
  const yards = Number.isFinite(result.yards) ? result.yards : 0;
  state.result = { ...result, yards: Math.round(yards * 10) / 10, t: state.t, timeToThrow: state.throwInfo ? state.throwInfo.t : null };
  if (state.ball.state === "air") state.ball.state = "dead";
}

function log(state, kind, text) {
  state.events.push({ t: state.t, kind, text, phase: state.phase });
}

export function familyOf(state) {
  return COVERAGES[state.coverageKey].family;
}

export { FORMATIONS, CONCEPTS };
