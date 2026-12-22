// Generalized hands-off AI passer for Playbook Designer.
// Evaluates custom waypoint read progressions (1 -> 2 -> 3, Hot, Checkdown)
// using qb/js/sim/ball.js flight & closingDistance physics and its own seeded
// dice stream (never drawing from state.rng).
import { FIELD_WIDTH } from "../../../qb/js/sim/field.js";
import { clamp } from "../../../qb/js/sim/geom.js";
import { hypot, atan2 } from "../../../qb/js/sim/math.js";
import { throwSpeed, closingDistance, CATCH_REACH_T, arrivalShare, launch } from "../../../qb/js/sim/ball.js";
import { predictCustomRoute } from "./custom-routes.js";

const THINK_STEP = 0.1;
const SIDELINE_PAD = 1.5;

export const DEFAULT_PASSER_PROFILE = {
  processing: 0.76,
  poise: 0.74,
  arm: 56,
  openBar: 0.78,
  lateBar: 0.56,
  hotBar: 0.36,
};

export function createPasserAi(dice, profile = DEFAULT_PASSER_PROFILE) {
  return {
    dice,
    profile,
    nextThink: 0.18,
    readIdx: 0,
    lookT: 0,
    activeReadId: null,
    bias: new Map(),
    threw: null,
    log: [],
  };
}

export function chooseThrowType(state, r, aim) {
  const depth = aim.y - state.los;
  const dist = hypot(aim.x - state.qb.x, aim.y - state.qb.y);
  if (depth <= 1.5) return "bullet";
  if (depth >= 21 || dist >= 28) return "lob";
  if (depth >= 12 || r.route?.traits?.routeKey === "corner" || r.route?.traits?.routeKey === "wheel") return "touch";
  return "bullet";
}

// Measure how open a throw to receiver `r` is right now on the engine's scale
// (~0.7 when closest closing defender arrives with the ball, higher = wider open).
export function evaluateWindow(state, r) {
  const qb = state.qb;
  const rawDist = hypot(r.x - qb.x, r.y - qb.y);
  const guessType = r.y - state.los >= 20 ? "lob" : r.y - state.los >= 11 ? "touch" : "bullet";
  const tEst = clamp(rawDist / throwSpeed(guessType, Math.max(4, rawDist), state.knobs.arm), 0.18, 2.3);
  const P = predictCustomRoute(r, tEst, state);
  const type = chooseThrowType(state, r, P);
  const dist = hypot(P.x - qb.x, P.y - qb.y);
  const T = clamp(dist / throwSpeed(type, Math.max(4, dist), state.knobs.arm), 0.18, 2.5);
  const lead = predictCustomRoute(r, T, state);

  const oob = lead.x < SIDELINE_PAD || lead.x > FIELD_WIDTH - SIDELINE_PAD;
  let nearest = Infinity;
  let nearestDef = null;
  for (const d of state.defense) {
    if (d.rush && d.rush.phase !== "dropped") continue;
    const reachT = CATCH_REACH_T * arrivalShare(lead.y - state.los);
    const cd = closingDistance(d, lead, reachT + T * 0.42, r);
    const dAt = hypot(d.x - lead.x, d.y - lead.y);
    const eff = Math.min(dAt, cd);
    if (eff < nearest) {
      nearest = eff;
      nearestDef = d;
    }
  }
  // Normalize separation in yards to window openness (~0.7 at 2.1 yd closing sep).
  const open = oob ? 0 : clamp((nearest - 0.65) / 2.2, 0, 1.85);
  return { P: lead, type, dist, T, depth: lead.y - state.los, sep: nearest, open, oob, nearestDef };
}

function routeIsReady(state, r) {
  if (!r || !r.route || r.route.block || r.status === "blocking") return false;
  if (r.route.delay > 0 && state.t < r.route.delay + 0.25) return false;
  if (r.status === "settled") return true;
  if (r.route.pts.length <= 1) return state.t >= 0.45;
  // Wait until receiver approaches or clears first break for multi-leg routes.
  const first = r.route.pts[0];
  return r.route.idx >= 1 || hypot(first.x - r.x, first.y - r.y) < 2.2 || state.t >= 1.35;
}

function perceivedOpen(ai, state, r, w) {
  if (!ai.bias.has(r.id)) {
    ai.bias.set(r.id, ai.dice.gauss(0, 0.06 + 0.35 * (1 - ai.profile.processing)));
  }
  const pressureNoise = state.pressure.level === "clean" ? 0.03 : 0.1;
  const underBonus = w.open > 0.15 && w.depth <= 6 ? 0.22 * clamp((6 - w.depth) / 4, 0, 1) : 0;
  return w.dist > ai.profile.arm ? -1 : w.open + underBonus + ai.bias.get(r.id) + ai.dice.gauss(0, pressureNoise);
}

function fireThrow(ai, state, target, w, why) {
  const qb = state.qb;
  const eyeAngle = atan2(w.P.y - qb.y, w.P.x - qb.x);
  state.qbEyes = { angle: eyeAngle, stare: 0.4, targetId: target.id };
  const pressure = state.pressure.level === "hurried" ? 0.7 : state.pressure.level === "muddy" ? 0.3 : 0;
  const hit = state.pressure.ttc < 0.35;
  const platform = state.drop?.boot ? "moving" : state.qbSet ? "set" : "moving";
  const b = launch(
    state,
    w.P,
    w.type,
    {
      targetId: target.id,
      pressure,
      hit,
      platform,
      eyeAngle,
      flip: w.depth <= 1.2 && w.dist <= 7,
    },
    state.rng
  );
  state.phase = "air";
  state.throwInfo = {
    t: state.t,
    targetId: target.id,
    type: w.type,
    aim: { ...w.P },
    open: w.open,
    sep: w.sep,
    depth: w.depth,
    why,
    throwaway: false,
  };
  ai.threw = { id: target.id, t: state.t, why, open: w.open, type: w.type };
  ai.log.push({ t: state.t, kind: "throw", targetId: target.id, why, open: w.open });
  return b;
}

function fireThrowaway(ai, state, why) {
  const qb = state.qb;
  const side = qb.x < FIELD_WIDTH / 2 ? -1 : 1;
  const aim = { x: side < 0 ? -1.5 : FIELD_WIDTH + 1.5, y: Math.max(state.los + 3, qb.y + 8) };
  launch(state, aim, "bullet", { throwaway: true, pressure: 0.6, platform: "moving", eyeAngle: 0, noError: true }, state.rng);
  state.phase = "air";
  state.throwInfo = { t: state.t, targetId: null, type: "bullet", aim, throwaway: true, why };
  ai.threw = { id: null, t: state.t, why };
  ai.log.push({ t: state.t, kind: "throwaway", why });
}

// One tick of the autonomous passer AI during live pass plays.
export function passerAiStep(ai, state) {
  if (state.phase !== "live" || state.ball.state !== "held" || state.qbRunner || ai.threw) return;

  const passNode = state.passNode;
  const orderedIds = (passNode?.reads || []).filter((id) => {
    const p = state.byId[id];
    return p && p.route && !p.route.block && (state.noFlags || p.eligible);
  });
  // Append any other route-runners not explicitly numbered in reads.
  for (const r of state.receivers) {
    if (r.route && !r.route.block && !orderedIds.includes(r.id) && (state.noFlags || r.eligible)) {
      orderedIds.push(r.id);
    }
  }
  if (!orderedIds.length) {
    if (state.t >= 0.85) state.qbRunner = true;
    return;
  }

  // Aim QB eyes at active read every tick so zone defenders react smoothly.
  const lookTarget = state.byId[orderedIds[Math.min(ai.readIdx, orderedIds.length - 1)]] || state.byId[orderedIds[0]];
  if (lookTarget) {
    ai.activeReadId = lookTarget.id;
    const ang = atan2(lookTarget.y - state.qb.y, lookTarget.x - state.qb.x);
    state.qbEyes = { angle: ang, stare: Math.min(1.2, (state.qbEyes?.stare || 0) + 0.015), targetId: lookTarget.id };
  }

  if (state.t < ai.nextThink) return;
  ai.nextThink = state.t + THINK_STEP;

  // Don't throw before minimum drop/fake beat unless an unblocked rusher is in his lap.
  const minDropT = state.drop?.fake ? 0.92 : state.drop?.style === "quick" ? 0.42 : 0.62;
  const freeRusher = state.rushers.find((d) => d.rush && d.rush.phase === "free");
  const urgent = state.pressure.ttc < 0.95 || (freeRusher && state.pressure.ttc < 1.35);

  if (urgent && state.t >= 0.45) {
    // Hot throw against free rusher / heavy heat.
    const hotId = passNode?.hotId && state.byId[passNode.hotId] ? passNode.hotId : orderedIds[0];
    const hotRec = state.byId[hotId];
    if (hotRec && hotRec.route && !hotRec.route.block && (state.noFlags || hotRec.eligible)) {
      const hw = evaluateWindow(state, hotRec);
      if (perceivedOpen(ai, state, hotRec, hw) >= ai.profile.hotBar) {
        fireThrow(ai, state, hotRec, hw, freeRusher ? "hot" : "pressure");
        return;
      }
    }
    // Check best available underneath option before bailing.
    let best = null;
    for (const id of orderedIds) {
      const r = state.byId[id];
      if (!r || r.status === "blocking") continue;
      const w = evaluateWindow(state, r);
      const pOpen = perceivedOpen(ai, state, r, w);
      if (!best || pOpen > best.pOpen) best = { r, w, pOpen };
    }
    if (best && best.pOpen >= 0.42) {
      fireThrow(ai, state, best.r, best.w, "pressure");
      return;
    }
    if (state.pressure.ttc < 0.65) {
      if (ai.dice.chance(ai.profile.poise * 0.65)) {
        fireThrowaway(ai, state, "pressure");
      } else {
        state.qbRunner = true;
      }
      return;
    }
  }

  if (state.t < minDropT) return;

  // Work custom read progression in order: 1 -> 2 -> 3 ...
  const curId = orderedIds[Math.min(ai.readIdx, orderedIds.length - 1)];
  const cur = state.byId[curId];
  if (cur && routeIsReady(state, cur)) {
    const w = evaluateWindow(state, cur);
    const pOpen = perceivedOpen(ai, state, cur, w);
    const bar = ai.profile.openBar + (w.depth >= 18 ? 0.08 : 0);
    if (pOpen >= bar) {
      fireThrow(ai, state, cur, w, `read${ai.readIdx + 1}`);
      return;
    }
    ai.lookT += THINK_STEP;
    if (ai.lookT >= 0.36 && ai.readIdx < orderedIds.length - 1) {
      ai.readIdx += 1;
      ai.lookT = 0;
    }
  } else if (state.t >= minDropT + 0.55 && ai.readIdx < orderedIds.length - 1) {
    ai.readIdx += 1;
    ai.lookT = 0;
  }

  // Late in progression or pocket aging: take checkdown / best open receiver / scramble / throwaway.
  if (state.t >= 2.25 || (ai.readIdx >= orderedIds.length - 1 && ai.lookT >= 0.36)) {
    let best = null;
    for (const id of orderedIds) {
      const r = state.byId[id];
      if (!r || r.status === "blocking") continue;
      const w = evaluateWindow(state, r);
      const pOpen = perceivedOpen(ai, state, r, w);
      if (!best || pOpen > best.pOpen) best = { r, w, pOpen };
    }
    if (best && best.pOpen >= ai.profile.lateBar) {
      fireThrow(ai, state, best.r, best.w, best.r.id === passNode?.checkdownId ? "checkdown" : "lateRead");
      return;
    }
    if (state.t >= 3.35) {
      if (best && best.pOpen >= 0.35) {
        fireThrow(ai, state, best.r, best.w, "lateForced");
      } else if (state.t >= 3.8) {
        fireThrowaway(ai, state, "covered");
      } else {
        state.qbRunner = true;
      }
    }
  }
}
