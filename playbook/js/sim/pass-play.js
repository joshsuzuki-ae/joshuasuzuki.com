// Everybody but the passer on a pass play: how the drop is timed, what the
// defense does at the snap, and how receivers, blockers, rushers and cover men
// move. Coverage and the rush themselves are qb/js/sim; this fills in the
// state they expect from a play that somebody drew.
import { FIELD_WIDTH, GOAL_OPP, END_LINE_OPP } from "../../../qb/js/sim/field.js";
import { clamp, lerp } from "../../../qb/js/sim/geom.js";
import { hypot, exp, sin, cos } from "../../../qb/js/sim/math.js";
import { steer, brake, moveDir } from "../../../qb/js/sim/players.js";
import { COVERAGES, fakeRead } from "../../../qb/js/sim/defense.js";
import { coverageStep } from "../../../qb/js/sim/coverage.js";
import { assignProtection, initRush, rushStep, blockStep, blockSkill } from "../../../qb/js/sim/rush.js";
import { stepCustomRoute } from "./custom-routes.js";
import { cutOff } from "./ball-carrier.js";

// When he is set to throw, how many times he hitches after that and how long
// each takes, and how long the fake lasts, in seconds.
const TIMING = {
  quick: { setTime: 0.9, hitches: 1, beat: 0.4, fake: 0 },
  "3step": { setTime: 1.35, hitches: 2, beat: 0.42, fake: 0 },
  "5step": { setTime: 1.8, hitches: 2, beat: 0.45, fake: 0 },
  pa: { setTime: 1.95, hitches: 2, beat: 0.45, fake: 0.6 },
  boot: { setTime: 1.9, hitches: 1, beat: 0.45, fake: 0.6 },
};

export function setUpDrop(style, cfg, isRunPlay) {
  return { style, setDepth: cfg.depth, boot: cfg.boot, run: isRunPlay, ...(TIMING[style] || TIMING["3step"]) };
}

const ROLL_SPREAD = 1.1; // yards deeper or shallower that he rolls out from one snap to the next

// How long a block holds, as a share of what qb/js/sim/rush.js gives it, and
// how much that differs from one rusher and snap to the next.
const EDGE_WIN = 0.35;
const INSIDE_WIN = 0.9;
const WIN_SPREAD = 0.9;

const PRESS_REACH = 2.4; // yards: a corner this close at the snap gets his hands on his man
const SAFETY_FIT = 0.6; // how much a quarters safety has to believe the fake to come up for it

const PICKED_UP = 3; // seconds, before the shares above, that a man picked up late is held
const COMES = 0.85; // the share of blitzes on which the end a boot leaves alone goes straight for the passer
// When, in seconds after the snap, a rusher nobody blocks comes for the passer,
// from the soonest to the latest: once he sees that nobody has him, or has seen
// through the fake. The end a boot leaves alone goes for the fake first or stays home.
const COMES_AT = { atOnce: [0, 0.7], fake: [0.25, 0.9], chases: [0.6, 1.15], home: [1.5, 2.6] };
const FEELS_OUT = 0.2; // how fast he comes up until then, as a share of his speed: any faster and a late start is made up by the line
const EDGE_KEPT = 0.5; // yards out he steps while he looks, on the side a boot is headed for
const HOME_TILL = 4.5; // yards: with the passer this near him he stops waiting
const SLIDES = { slideLeft: -1, slideRight: 1 };
const SLIDE_STEP = 0.65; // yards over that a sliding lineman steps, as in qb/js/sim/rush.js
const TO_THE_END = 0.6; // yards inside an end that a tackle set to slide out to him steps
const KICK_REACH = 5; // yards out a lineman with nobody goes to get an end

// An end lined up outside a tight end who runs a route is still the tackle's,
// unless he is staying out there for a boot, or gone after the fake.
function kickOut(state) {
  for (const d of state.rushers) {
    if ((d.pos !== "EDGE" && d.pos !== "DL") || d.rush.blockerId || d.rush.contain || d.rush.chaseFake) continue;
    let b = null;
    for (const o of state.blockers) if (o.pos === "OL" && !o.block?.rusherId && Math.abs(o.x - d.x) < (b ? Math.abs(b.x - d.x) : KICK_REACH)) b = o;
    if (!b) continue;
    d.rush.blockerId = b.id;
    d.rush.phase = "approach";
    d.rush.freeAt = null;
    d.rush.winT = PICKED_UP * state.knobs.rushTime * exp(state.dice.gauss(0, 0.22));
    b.block = { rusherId: d.id, engaged: false };
  }
}

const ownSlide = (b) => (b.pos === "OL" && SLIDES[b.assignSpec.block?.kind]) || 0;

// Which way the line slides: the play's way, unless most of the linemen are set
// to slide the other way themselves.
function lineSlide(play, blockers) {
  const line = blockers.filter((b) => b.pos === "OL");
  const against = line.filter((b) => ownSlide(b) === -play);
  return against.length > line.length / 2 ? -play : play;
}

// The end a tackle set to slide out, away from the rest of the line, goes to get:
// the one on his side who would come free.
function endToGet(state, b, own) {
  const { rushers, blockers, slide, ballX, drop } = state;
  if (own === slide || (b.x - ballX) * own <= 0 || (b.label !== "LT" && b.label !== "RT") || (drop.boot && own === state.bootSide)) return null;
  const { free } = assignProtection(blockers, rushers, slide, ballX);
  return rushers.find((r) => (r.pos === "EDGE" || r.pos === "DL") && (r.x - b.x) * own > TO_THE_END && Math.abs(r.x - b.x) < KICK_REACH && free.includes(r.id)) || null;
}

// Who has whom, as qb/js/sim/rush.js gives it out. It slides the line one way, so
// a lineman set to slide himself is stood where that comes out at the gap he is
// told to step to.
function giveOutRushers(state) {
  const { blockers, ballX } = state;
  state.slide = lineSlide(state.slide, blockers);
  const { slide } = state;
  const slides = (x) => (x - ballX) * slide >= -0.2;
  state.blockers = blockers.map((b) => {
    const own = ownSlide(b);
    if (!own || (own === slide && slides(b.x))) return b;
    const end = endToGet(state, b, own);
    if (end) return { ...b, x: end.x - own * TO_THE_END };
    const x = b.x + own * SLIDE_STEP;
    return { ...b, x: slides(x) ? x - slide * SLIDE_STEP : x };
  });
  initRush(state, state.rng);
  state.blockers = blockers;
}

export function setUpDefense(state) {
  const { rng, drop, los } = state;
  const qb = state.qb;
  state.qbStart = { x: qb.x, y: qb.y };
  const deeper = drop.boot ? clamp(state.dice.gauss(0, ROLL_SPREAD), -1.8, 2) : 0;
  state.dropTarget = {
    x: clamp(qb.x + (drop.boot ? state.bootSide * 6.5 : 0), 5, FIELD_WIDTH - 5),
    y: clamp(los - Math.max(los - qb.y, drop.setDepth) - deeper, 1, los - 1.5),
  };
  state.beats = [drop.setTime];
  for (let i = 1; i <= drop.hitches; i++) state.beats.push(drop.setTime + i * drop.beat);
  state.lastBeat = state.beats[state.beats.length - 1];
  state.fake = drop.fake ? fakeRead(state.runCred) : null;

  for (const r of state.receivers) {
    r.status = r.route.delay > 0 ? "check" : "route";
    r.held = 1;
    r.contact = null;
    r.releaseDelay = 0;
    const end = r.route.pts[r.route.pts.length - 1];
    r.crosser = Math.abs(r.x - state.ballX) >= 3 && (end.x - state.ballX) * (r.x - state.ballX) < 0;
    if (r.route.delay > 0) r.block = { rusherId: null, help: true, only: null };
  }

  const rotate = clamp(state.knobs.rotateTime + rng.gauss(0, 0.06), 0.2, 0.7);
  state.rushers = [];
  for (const d of state.defense) {
    const a = d.ai.assign;
    d.engagedBy = null;
    d.pair = null;
    if (a.t === "rush" || a.t === "blitz") state.rushers.push(d);
    d.ai.rotateDelay = hypot(d.x - d.truePre.x, d.y - d.truePre.y) > 2.5 ? rotate : 0;
    if (a.t === "man" && state.press && d.pos === "CB") {
      const r = state.byId[a.targetId];
      if (r && r.route && hypot(r.x - d.x, r.y - d.y) < PRESS_REACH) {
        a.press = true;
        r.releaseDelay = clamp(rng.gauss(0.24, 0.12), 0, 0.5);
      }
    }
    if (!state.fake) continue;
    const bite = state.fake.linebacker;
    if (d.pos === "LB") {
      d.ai.paBite = Math.min(1, bite);
      d.ai.biteY = los + 2.2 - d.ai.paBite;
      d.ai.addOnAt = drop.fake + 0.15 + state.fake.addOnDelay;
    } else if (d.pos === "S" && a.t === "zone" && /^quarter[SW]I$/.test(a.zone) && bite > SAFETY_FIT) {
      d.ai.runFit = { until: drop.fake * bite, y: los + 7, k: bite };
    }
  }
  giveOutRushers(state);
  if (COVERAGES[state.coverageKey].pressure && state.dice.chance(COMES)) for (const d of state.rushers) d.rush.contain = d.rush.chaseFake = false;
  kickOut(state);

  // No two snaps are played alike: a rusher wins at once or not at all, a
  // cover man is a step early or late, a receiver comes off the ball clean or doesn't.
  const { dice } = state;
  for (const d of state.rushers) if (d.rush) d.rush.winT *= (d.pos === "EDGE" ? EDGE_WIN : INSIDE_WIN) * exp(dice.gauss(0, WIN_SPREAD));
  for (const d of state.defense) {
    d.ai.react *= exp(dice.gauss(0, 0.35));
    d.ai.ballReact *= exp(dice.gauss(0, 0.2));
    d.attrs.speed *= 1 + clamp(dice.gauss(0, 0.02), -0.05, 0.05);
  }
  for (const r of state.receivers) {
    r.releaseDelay += Math.abs(dice.gauss(0, 0.08));
    r.attrs.speed *= 1 + clamp(dice.gauss(0, 0.02), -0.05, 0.05);
  }
  for (const d of state.rushers) if (!d.rush.blockerId) d.ai.comesAt = dice.range(...COMES_AT[d.rush.contain ? "home" : d.rush.chaseFake ? "chases" : drop.fake ? "fake" : "atOnce"]);
}

// A rusher nobody blocks, until he comes.
function waits(state, d, dt) {
  const { rush, truePre } = d;
  if (rush.blockerId || !(state.t < d.ai.comesAt) || (rush.contain && hypot(d.x - state.qb.x, d.y - state.qb.y) < HOME_TILL)) {
    if (d.ai.comesAt !== undefined) rush.contain = rush.chaseFake = false;
    return false;
  }
  if (rush.contain) {
    d.faceTarget = { x: state.qb.x, y: state.qb.y };
    steer(d, state.dropTarget.x + state.bootSide * 1.5, state.los - 1.2, dt, { speedFrac: 0.7 });
  } else if (rush.chaseFake) {
    steer(d, state.ballX - state.bootSide * 2.5, state.los - 0.8, dt, { arrive: false });
  } else {
    const outside = (truePre.x - state.ballX) * state.bootSide > 0;
    steer(d, outside ? truePre.x + state.bootSide * EDGE_KEPT : lerp(truePre.x, state.ballX, 0.2), state.los + 0.2, dt, { speedFrac: state.fake ? 0.5 : FEELS_OUT });
  }
  return true;
}

export function stepDropback(state, dt) {
  const { qb, drop, t } = state;
  if (state.phase !== "live") {
    brake(qb, dt);
    return;
  }
  const eyes = state.qbEyes;
  if (eyes) qb.faceTarget = { x: qb.x + cos(eyes.angle) * 10, y: qb.y + sin(eyes.angle) * 10 };
  if (state.escape) {
    // Flushed: he runs for the edge with his eyes still up.
    qb.faceTarget = null;
    moveDir(qb, state.escape.dir, state.escape.up, 0.92, dt);
    return;
  }
  if (!state.qbSet) {
    if (drop.fake && t < drop.fake) {
      const back = state.receivers.concat(state.blockers).find((p) => p.pos === "RB" || p.pos === "FB");
      steer(qb, back ? lerp(state.qbStart.x, back.home.x, 0.5) : state.qbStart.x, state.qbStart.y - 0.8, dt, { arrive: true, speedFrac: 0.7 });
      return;
    }
    qb.faceTarget = drop.boot ? null : qb.faceTarget;
    const s = clamp(t / drop.setTime, 0, 1);
    steer(qb, drop.boot ? state.dropTarget.x : lerp(state.qbStart.x, state.dropTarget.x, s), lerp(state.qbStart.y, state.dropTarget.y, Math.min(1, s * 1.15)), dt, { arrive: !drop.boot });
    if (t >= drop.setTime) {
      state.qbSet = true;
      state.setPoint = { x: qb.x, y: qb.y };
    }
    return;
  }
  // A boot keeps rolling until he pulls up or runs out of room.
  if (drop.boot && !state.pulledUp && t < drop.setTime + 1.4 && qb.x > 6 && qb.x < FIELD_WIDTH - 6) {
    moveDir(qb, state.bootSide, 0.12, 0.5, dt);
    return;
  }
  // In the pocket he steps up under a rusher coming around the edge, and hitches on each beat.
  const p = state.pressure;
  const from = p.rusherId ? state.byId[p.rusherId] : null;
  const room = state.los - 3.2 - qb.y;
  if (from && from.rush && from.rush.edge && from.rush.phase === "free" && p.ttc < 0.9 && from.y < qb.y + 2.2 && room > 0) {
    moveDir(qb, from.x > qb.x ? -0.35 : 0.35, 1, 0.6, dt);
  } else if (t < state.lastBeat && qb.y < state.setPoint.y + 0.8 && room > 0) moveDir(qb, 0, 1, 0.12, dt);
  else brake(qb, dt);
  state.qbDrift = clamp((state.setPoint.y - qb.y - 0.8) / 2.5, 0, 1);
}

export function stepReceiver(state, r, dt) {
  const ball = state.ball;
  const rt = r.route;
  if (state.phase === "air" && ball.targetId === r.id) {
    r.faceTarget = null;
    r.held = 1;
    // He runs through a ball that leads him and waits on one that doesn't.
    const left = Math.max(0.05, ball.T - (state.t - ball.releaseT));
    const dist = hypot(ball.target.x - r.x, ball.target.y - r.y);
    steer(r, ball.target.x, ball.target.y, dt, { arrive: dist < r.attrs.speed * left * 0.75 });
    return;
  }
  if (rt.delay > 0 && state.t < rt.delay) {
    // Chip or fake first, then out.
    const fakeSide = state.drop.fake && state.t < state.drop.fake && (r.pos === "RB" || r.pos === "FB");
    if (fakeSide) steer(r, lerp(r.home.x, state.ballX, 0.7), state.los - 2, dt, { speedFrac: 0.6 });
    else blockStep(state, r, dt);
    if (r.y > state.los - 0.3 && r.vy > 0) r.vy = 0;
    return;
  }
  if (r.status === "check") r.status = "route";
  if (!r.contact) r.held = state.t < rt.delay + r.releaseDelay ? 0.4 : 1;
  if (!rt.finished || rt.pts[rt.pts.length - 1].stop) {
    stepCustomRoute(state, r, dt);
    return;
  }
  // Past the last point of the drawing: he keeps going the way it was headed,
  // and works back to the passer when he runs out of field.
  if (r.status === "settled") {
    r.faceTarget = { x: state.qb.x, y: state.qb.y };
    brake(r, dt);
    return;
  }
  const h = finalHeading(r);
  if ((h.x < 0 && r.x < 3) || (h.x > 0 && r.x > FIELD_WIDTH - 3) || r.y > END_LINE_OPP - 2.5) {
    r.status = "settled";
    return;
  }
  r.faceTarget = null;
  steer(r, r.x + h.x * 8, r.y + h.y * 8, dt, { speedFrac: rt.pts[rt.pts.length - 1].pace, arrive: false });
}

export function finalHeading(r) {
  const pts = r.route.pts;
  if (!r.route.heading) {
    const to = pts[pts.length - 1];
    const from = pts.length >= 2 ? pts[pts.length - 2] : r.home;
    const l = hypot(to.x - from.x, to.y - from.y) || 1;
    r.route.heading = { x: (to.x - from.x) / l, y: (to.y - from.y) / l };
  }
  return r.route.heading;
}

export function stepPassBlocker(state, b, dt) {
  const kind = b.assignSpec?.block?.kind;
  const r = b.block && b.block.rusherId ? state.byId[b.block.rusherId] : null;
  if (state.drop.fake && state.t < state.drop.fake && (kind === "runDrive" || kind === "pullLead") && !(r && r.rush.phase === "engaged")) {
    // Selling the run: he fires out at the man he has.
    const tx = r ? r.x : b.home.x + (b.assignSpec.block.dir || 0) * 1.5;
    steer(b, clamp(tx, b.home.x - 2.5, b.home.x + 2.5), state.los + 0.2, dt, { speedFrac: 0.7 });
  } else blockStep(state, b, dt);
  // Linemen stay close enough to the line for a pass to be legal.
  if (b.y > state.los + 0.8) {
    b.y = state.los + 0.8;
    if (b.vy > 0) b.vy = 0;
  }
}

// His man stayed in to block, so he comes too. A blocker with nobody picks him
// up, and has seen him coming from depth.
function addToRush(state, d) {
  const spare = state.blockers.find((b) => b.id === d.ai.assign.targetId && b.block && !b.block.rusherId)
    || state.blockers.reduce((m, b) => (b.block && b.block.help && !b.block.rusherId && (!m || hypot(b.x - d.x, b.y - d.y) < hypot(m.x - d.x, m.y - d.y)) ? b : m), null);
  d.rush = {
    blockerId: spare ? spare.id : null,
    phase: spare ? "approach" : "free",
    edge: false,
    side: d.x < state.ballX ? -1 : 1,
    engagedT: 0,
    winT: spare ? PICKED_UP * state.knobs.rushTime * blockSkill(state, spare.id) * exp(state.dice.gauss(0, 0.25)) : 0,
  };
  if (spare) spare.block = { rusherId: d.id, engaged: false };
  else d.ai.comesAt = state.t + state.dice.range(...COMES_AT.atOnce);
  state.rushers.push(d);
}

const DEEP_FROM = 10; // yards downfield, a second from now, that make a route a deep man's
const DEEP_KEEP = 3; // yards deeper another route has to be before he leaves the one he has
const SHOWS_BY = 2.5; // seconds by which a receiver has shown whether he is going deep
const DEEP_LEND = 5; // yards past his zone a deep man with nobody goes to help

const OUTSIDE = 20; // yards across: a deep zone on the sideline narrower than this is a corner's

// The widest receiver in a corner's part of the field is his while he is going
// deep or may still be: somebody inside him never draws the corner away.
function cornersMan(state, d) {
  const z = state.zones[d.ai.assign.zone];
  const left = z.x0 <= 5;
  if ((!left && z.x1 < FIELD_WIDTH - 5) || z.x1 - z.x0 > OUTSIDE) return null;
  let r = null;
  for (const o of state.receivers) {
    if (o.status !== "blocking" && o.status !== "check" && o.x > z.x0 && o.x < z.x1 && (!r || (left ? o.x < r.x : o.x > r.x))) r = o;
  }
  if (!r || r.status !== "route" || r.y < state.los - 1.5) return null;
  const x = r.x + r.vx;
  const deep = r.y + r.vy - state.los;
  if (deep >= DEEP_FROM) return r.vy > 2 && x > z.x0 - 1.5 && x < z.x1 ? r : null;
  return state.t < SHOWS_BY && !r.route.finished && r.vy > -1 ? r : null;
}

// Who the deep men have. Each takes the deepest route coming into his own part
// of the field and a spare one leans to help next door, so two safeties never
// trade halves. qb/js/sim/coverage.js reads this in place of its own plan.
function planDeep(state) {
  const { los } = state;
  const men = state.defense.filter((d) => !d.rush && d.ai.assign.t === "zone" && state.zones[d.ai.assign.zone]?.kind === "deep");
  const plan = new Map();
  state.deepPlan = plan;
  state.deepPlanT = state.t;
  state.deepMen = men.length;
  const routes = [];
  for (const r of state.receivers) {
    if (r.status === "check") continue;
    const deep = r.y + r.vy - los;
    if (deep >= DEEP_FROM) routes.push({ r, x: r.x + r.vx, deep, up: r.vy > 2 && r.vy > 0.5 * Math.abs(r.vx) });
  }
  if (!routes.length) return;
  routes.sort((a, b) => b.deep - a.deep);
  const taken = new Set();
  for (const d of men) {
    const r = cornersMan(state, d);
    if (!r) continue;
    plan.set(d.id, r);
    d.ai.deepId = r.id;
    taken.add(r.id);
  }
  const pick = (d, pad, spare) => {
    const z = state.zones[d.ai.assign.zone];
    let best = null;
    let most = -Infinity;
    for (const o of routes) {
      if (o.x < z.x0 - pad || o.x > z.x1 + pad || (!o.up && o.deep < z.ld - 2)) continue;
      const k = o.deep + (d.ai.deepId === o.r.id ? DEEP_KEEP : 0) - (taken.has(o.r.id) ? 12 : 0) - 0.15 * Math.abs(o.x - d.x);
      if (k > most && !(spare && !o.up)) {
        most = k;
        best = o.r;
      }
    }
    if (!best) return;
    plan.set(d.id, best);
    d.ai.deepId = best.id;
    taken.add(best.id);
  };
  for (const d of men) if (!plan.has(d.id)) pick(d, 0.5, false);
  for (const d of men) if (!plan.has(d.id)) pick(d, DEEP_LEND, true);
}

const BETWEEN = 4; // yards over the deeper of two seams the middle safety stays
const EYES_LEAN = 0.25; // how much of the way from the middle to one of them the passer's eyes take him

// The one man in the middle with two routes running up either side of him stays
// between them until the ball is thrown, and leans where the passer looks.
function planSplit(state) {
  state.split = null;
  if (state.phase !== "live") return;
  const d = state.defense.find((m) => !m.rush && m.ai.assign.t === "zone" && m.ai.assign.zone === "thirdM");
  if (!d) return;
  const z = state.zones.thirdM;
  const others = new Set([...state.deepPlan].filter(([id]) => id !== d.id).map(([, r]) => r));
  const up = state.receivers.filter((r) => straightUp(r) && !others.has(r) && r.y + r.vy - state.los >= DEEP_FROM && r.x > z.x0 - 2 && r.x < z.x1 + 2).sort((a, b) => a.x - b.x);
  if (up.length < 2) return;
  const a = up[0];
  const b = up[up.length - 1];
  let x = (a.x + b.x) / 2;
  const seen = state.qbEyes && up.find((r) => r.id === state.qbEyes.targetId);
  if (seen) x = lerp(x, seen.x, EYES_LEAN);
  state.split = { d, x, y: Math.max(a.y, b.y) + Math.max(a.vy, b.vy) * 0.8 + BETWEEN };
}

function splitThem(state, d, dt) {
  const { x, y } = state.split;
  d.faceTarget = { x: state.qb.x, y: state.qb.y };
  steer(d, x, Math.max(y, state.los + state.zones.thirdM.ld - 2), dt, { arrive: false });
}

const CARRY_FROM = 1.5; // yards downfield a man has to be, going straight up, before an underneath man runs with him
const CARRY_TO = 20; // and where he is let go
const CARRY_REACH = 5; // yards to either side an underneath man will go to get on him
const TURNS_AT = 4.5; // yards short of him the man is when he turns to run
const TURNS_EARLY = 7; // and when two or more of them have no deep man: then he turns as they come off the line
const SHORT = 9; // yards downfield within which another route is reason enough to stay home

const straightUp = (r) => r.status === "route" && r.vy > 3.5 && r.vy > 1.6 * Math.abs(r.vx);

// Which underneath zone men run with somebody: a route going straight up that
// no deep man has takes the nearest one along, unless he has somebody short.
function planCarry(state) {
  const { los } = state;
  const had = new Set(state.deepPlan.values());
  if (state.split) had.delete(state.deepPlan.get(state.split.d.id));
  const plan = new Map();
  state.carryPlan = plan;
  const under = state.defense.filter((d) => !d.rush && d.ai.assign.t === "zone" && state.zones[d.ai.assign.zone]?.kind === "under" && !(d.ai.paBite && state.t < d.ai.addOnAt));
  const manned = new Set(state.defense.filter((d) => !d.rush && d.ai.assign.t === "man").map((d) => d.ai.assign.targetId));
  const flooded = state.receivers.filter((r) => straightUp(r) && r.home.y > los - 2.5 && !manned.has(r.id)).length > state.deepMen + 1;
  const turnsAt = flooded ? TURNS_EARLY : TURNS_AT;
  for (const r of state.receivers) {
    const deep = r.y - los;
    if (!straightUp(r) || had.has(r) || manned.has(r.id) || deep < (flooded ? -1 : CARRY_FROM) || deep > CARRY_TO) continue;
    let best = null;
    let least = CARRY_REACH;
    for (const d of under) {
      if (plan.has(d)) continue;
      const kept = d.ai.carryId === r.id;
      if (!kept && (r.y > d.y + 2.5 || r.y < d.y - turnsAt)) continue;
      const wide = Math.abs(r.x - d.x) - (kept ? 3 : 0);
      if (wide >= least || (!kept && state.receivers.some((o) => o !== r && o.status !== "blocking" && o.y > los - 1 && o.y < los + SHORT && !straightUp(o) && hypot(o.x - d.x, o.y - d.y) < CARRY_REACH))) continue;
      least = wide;
      best = d;
    }
    if (!best) continue;
    plan.set(best, r);
    best.ai.carryId = r.id;
  }
}

// On his inside hip, stride for stride.
function carry(state, d, r, dt) {
  d.faceTarget = null;
  let ty = Math.max(r.y, d.y) + r.vy * 0.3;
  if (state.situationDefense) {
    if (state.los >= GOAL_OPP - 12 && (r.status === "settled" || r.vy < 2.2) && r.y >= state.los + 2) {
      ty = r.y + 0.5;
    }
    ty = Math.min(ty, END_LINE_OPP - 1.4);
  }
  steer(d, r.x + r.vx * 0.3 + (r.x < state.ballX ? 0.7 : -0.7), ty, dt, { arrive: false });
}

const PAST = 1.2; // yards past him a man can be and still be ridden stride for stride

// A man who presses or trails, and whose man is coming straight up the field:
// he waits for him and turns with him, and never steps up as he runs past.
function ridesUp(state, d, r) {
  if (r.status !== "route" || r.y < state.los - 1.5 || r.vy < 1.5 * Math.abs(r.vx)) return false;
  return r.y < d.y - 0.6 || (straightUp(r) && r.y < d.y + PAST);
}

const WIDE_FROM = 8; // yards from the ball a receiver lined up at that make him one of the wide men
const OVER_HIM = 2.5; // yards a man stays above one who runs for the sideline before he turns up

// A wide receiver who starts for the sideline may still turn up it, so his man,
// or the corner with the flat there, slides along above him and does not come down.
function flatsMan(state, d) {
  const z = d.ai.assign.t === "zone" ? state.zones[d.ai.assign.zone] : null;
  if (!z || !z.flat) return null;
  return state.receivers.reduce((m, r) => (r.x > z.x0 && r.x < z.x1 && r.status === "route" && (!m || Math.abs(r.x - state.ballX) > Math.abs(m.x - state.ballX)) ? r : m), null);
}

function slidesOut(state, d, r) {
  const out = r.x < state.ballX ? -1 : 1;
  return r.status === "route" && Math.abs(r.home.x - state.ballX) > WIDE_FROM && r.vx * out > 1.5 && r.y > state.los - 1.5 && r.y < state.los + 6 && r.y < d.y + 0.5;
}

function slideOut(state, d, r, dt) {
  const over = r.y + Math.min(OVER_HIM, Math.max(0.8, d.y - r.y));
  d.faceTarget = null;
  steer(d, clamp(r.x + r.vx * 0.25, 0.8, FIELD_WIDTH - 0.8), over + Math.max(0, r.vy) * 0.35, dt, { arrive: false });
}

const UP_CLOSE = 3; // yards: a man this near his receiver at the snap has to turn with him at once
const TURNS_IN = 0.6; // the share of his reaction time it takes him, a move he expects

// Up on the line he is running a beat after the receiver comes off it.
// At the goal line the back of the end zone caps vertical threats, so a corner
// stays tight in phase rather than turning and sprinting out the back line.
function turnsNow(state, d, r) {
  if (state.situationDefense && state.goalLine) return false;
  return r.status === "route" && r.vy > 1 && r.vy > Math.abs(r.vx) && r.y > state.los - 1.5 && r.y < state.los + 5 && r.y > d.y - UP_CLOSE && r.y < d.y + PAST && state.t > r.route.delay + TURNS_IN * d.ai.react;
}

function letHimCome(state, d, r, dt) {
  if (straightUp(r) && r.y > d.y - TURNS_AT + 1) return carry(state, d, r, dt);
  d.faceTarget = { x: state.qb.x, y: state.qb.y };
  steer(d, clamp(r.x + (r.x < state.ballX ? 0.6 : -0.6), 0.8, FIELD_WIDTH - 0.8), Math.max(d.y, r.y + 0.5), dt, { speedFrac: 0.7 });
}

// A back swinging out is met where he will cross the line, not chased behind it.
function meetBack(state, d, r, dt) {
  const t = clamp((state.los + 1 - r.y) / Math.max(2.5, r.vy), 0.1, 0.9);
  const inside = r.x < state.ballX ? 0.6 : -0.6;
  d.faceTarget = null;
  steer(d, clamp(r.x + r.vx * t + inside, 0.8, FIELD_WIDTH - 0.8), Math.max(state.los + 1.8, Math.min(d.y, state.los + 4)), dt, { arrive: hypot(r.vx, r.vy) < 3 });
}

const AFTER_CATCH = 7.5; // yards a second he expects the catch to turn into, upfield

// The ball is up and he can't beat it there: he runs to where he will meet
// the man who catches it, instead of to the spot.
function rallies(state, d, dt) {
  const { ball } = state;
  const gone = state.t - ball.releaseT;
  if (ball.throwaway || gone < d.ai.ballReact + (d.faceTarget ? 0 : 0.18)) return false;
  const left = Math.max(0.05, ball.T - gone);
  const { x, y } = ball.target;
  // In the end zone there is no post-catch YAC — play the catch point directly.
  if (state.situationDefense && y >= GOAL_OPP) return false;
  if (hypot(x - d.x, y - d.y) < d.attrs.speed * left + 1.5) return false;
  const at = cutOff(d, x, y, 0, AFTER_CATCH, left);
  d.faceTarget = null;
  steer(d, at.x, at.y, dt, { arrive: false });
  return true;
}

export function stepPassDefender(state, d, dt) {
  if (state.deepPlanT !== state.t) {
    planDeep(state);
    planSplit(state);
    planCarry(state);
  }
  if (d.ai.rushConvert && !d.rush) addToRush(state, d);
  if (!d.rush) {
    if (state.qbRunner && state.qb.y > state.los - 1) {
      // The passer has crossed the line, or is about to: everybody comes up.
      d.faceTarget = null;
      steer(d, state.qb.x + state.qb.vx * 0.4, state.qb.y + state.qb.vy * 0.4, dt, { arrive: false, speedFrac: hypot(d.x - state.qb.x, d.y - state.qb.y) < 15 ? 0.95 : 0.6 });
      return;
    }
    if (state.phase === "air" && rallies(state, d, dt)) return;
    const a = d.ai.assign;
    const man = a.t === "man" && (state.phase === "live" || state.t - state.ball.releaseT < d.ai.ballReact) ? state.byId[a.targetId] : null;
    const wide = man || (state.phase === "live" ? flatsMan(state, d) : null);
    if (man && man.status === "route" && man.y < state.los - 0.3 && man.home.y < state.los - 2.5 && state.t > man.route.delay + d.ai.react) meetBack(state, d, man, dt);
    else if (man && turnsNow(state, d, man)) carry(state, d, man, dt);
    else if (man && (a.trail || a.press) && ridesUp(state, d, man)) letHimCome(state, d, man, dt);
    else if (wide && slidesOut(state, d, wide)) slideOut(state, d, wide, dt);
    else if (state.split?.d === d) splitThem(state, d, dt);
    else if (state.phase === "live" && state.carryPlan.has(d)) carry(state, d, state.carryPlan.get(d), dt);
    else coverageStep(state, d, dt);
    if (state.situationDefense && d.y > END_LINE_OPP - 1.0 && d.vy > 0) d.vy = 0;
    return;
  }
  if (state.phase !== "air") {
    if (!waits(state, d, dt)) rushStep(state, d, dt);
    return;
  }
  // The ball is gone: he pulls up and turns to look for it.
  if (d.rush.phase === "engaged" && state.t < state.ball.releaseT + 0.7) {
    brake(d, dt);
    return;
  }
  d.rush.phase = "free";
  steer(d, state.ball.target.x, state.ball.target.y, dt, { speedFrac: 0.6 });
}
