import {
  initLook,
  createCamera,
  cameraGoal,
  easeCamera,
  render,
  project,
  prepareTheme,
  cheer,
  lookSetting,
  CREDITS,
  lookState,
} from "../../qb/js/look.js";
import { FIELD_WIDTH, CENTER_X } from "../../qb/js/sim/field.js";
import { sin, cos, atan2, hypot } from "../../qb/js/sim/math.js";
import { whoFalls, tacklePlan, tackleCarry, freedState } from "../../qb/js/gameday/motion.js";
import { placeTagBox } from "../../qb/js/gameday/overlay.js";
import { cameraGoal as gamedayCameraGoal, framePoints as gamedayFramePoints, fitShot as gamedayFitShot } from "../../qb/js/gameday/rigs.js";
import { drawDiagram, drawBackfieldChips, isBackfieldBehindLine, routeList } from "./diagram.js";
import { playOf } from "./call.js";
import { isCustomCall, effectiveCustomPlan } from "./custom.js";
import { isRun } from "./install.js";

export { lookSetting, CREDITS, cheer };

// Where a camera behind the near goal line may sit without clipping the bowl
// (same stadium bounds as qb/js/gameday/rigs.js).
const WALL = -25;
const RIM_BACK = 52;
const CLEAR = 3;
const seatsAt = (d) =>
  d <= 28 ? 1.7 + (Math.max(0, d - 0.4) * 13.3) / 27.6 : Math.max(18.2, 18.2 + ((d - 26.5) * 19.8) / 25.5);
function inStadium(y, z) {
  const d = WALL - y;
  if (d <= 0) return z > 2;
  return d <= RIM_BACK && z >= seatsAt(d) + CLEAR;
}

const LINEMAN = { OL: 1, DL: 1, EDGE: 1 };
const NON_READ_ROUTES = new Set(["block", "mesh", "stalk"]);
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);

function bodyGirth(p) {
  return LINEMAN[p.pos] ? 0.45 : 0.31;
}

function isUnderCenterQbCenter(state, a, b, bxA, byA, bxB, byB) {
  if (state.phase !== "presnap") return false;
  const isPair = (a.role === "qb" && b.label === "C") || (b.role === "qb" && a.label === "C");
  if (!isPair) return false;
  return hypot(bxB - bxA, byB - byA) < 0.75;
}

// Visual-only drawn body separation across live snaps and dead-ball result piles
// (pre-snap motion/realignment, live pass/screen plays, 3D run film, and post-whistle
// tackles). Temporarily adjusts `p.x`/`p.y` strictly around `render()` and restores
// exact simulation coordinates right after so simulation outcomes never change.
// Never runs on the static Play Sheet.
export function createDrawnSeparator() {
  const offsets = new Map();
  const lastRaw = new Map();
  const engagedDur = new Map();
  const prevTrench = new Map();
  const releaseRem = new Map();
  let lastById = null;
  let lastPhase = null;
  let airBeat = 0;
  let deadKey = null;
  let deadTargets = null;

  const clear = () => {
    offsets.clear();
    lastRaw.clear();
    engagedDur.clear();
    prevTrench.clear();
    releaseRem.clear();
    lastById = null;
    lastPhase = null;
    airBeat = 0;
    deadKey = null;
    deadTargets = null;
  };

  function apply(state, { figScale = 1.25, dt = 0, cut = false, lead = 0, pose = null, W = 0, H = 0, on3d = false, paused = false } = {}) {
    if (!state) {
      clear();
      return () => {};
    }
    const isCut = cut || state.byId !== lastById;
    if (isCut) {
      offsets.clear();
      lastRaw.clear();
      engagedDur.clear();
      prevTrench.clear();
      releaseRem.clear();
      lastById = state.byId || null;
      lastPhase = null;
      airBeat = 0;
      deadKey = null;
      deadTargets = null;
    }

    if (paused && !isCut) {
      const saved = [];
      for (const list of [state.offense, state.defense]) {
        for (const p of list) {
          const cur = offsets.get(p.id);
          if (!cur) continue;
          saved.push([p, p.x, p.y]);
          p.x += cur[0];
          p.y += cur[1];
        }
      }
      return () => {
        for (const [p, sx, sy] of saved) {
          p.x = sx;
          p.y = sy;
        }
      };
    }

    const presnap = state.phase === "presnap";
    const dead = state.phase === "dead";
    if (!dead) {
      deadKey = null;
      deadTargets = null;
    }

    const effLead = dead ? 0 : lead;
    const isRunFilm = !!(state.run && state.phase === "yac");
    const scale = Math.max(1, figScale || 1);
    const moverId = presnap && state.motion && !state.motion.done ? state.motion.id : null;
    const airRemain =
      state.phase === "air" && state.ball && state.ball.state === "air" && state.ball.releaseT != null
        ? (state.ball.T || 0) - (state.t - state.ball.releaseT)
        : Infinity;
    const airTargetId =
      on3d && airRemain < 0.45
        ? state.ball.targetId || (state.throwInfo && state.throwInfo.targetId) || null
        : null;
    const carrierId = !presnap
      ? state.carrier || (state.ball && state.ball.state === "held" && state.qb ? state.qb.id : null) || airTargetId
      : null;
    const deadFallers = dead && state.result ? whoFalls(state) : null;
    const fallers = on3d && deadFallers ? deadFallers : null;

    // On 3D Gameday, the shared engine's tackle carry owns only the ball carrier
    // (or targeted receiver on ball arrival) and the closing tackler from contact
    // approach to the ground. Everyone else stays separated in live play and eases
    // apart cleanly after the whistle.
    const liveContact = new Map();
    let tacklerId = null;
    if (on3d && !presnap && !dead && carrierId) {
      const carrier =
        (state.byId && state.byId[carrierId]) ||
        state.offense.find((p) => p.id === carrierId) ||
        state.defense.find((p) => p.id === carrierId) ||
        null;
      if (carrier) {
        const foes = carrier.side === "O" ? state.defense : state.offense;
        const openField = state.phase === "yac" || state.phase === "air";
        const contactR = openField ? 1.95 : 1.75;
        let bestDist = Infinity;
        for (const d of foes) {
          if (d.down > 0) continue;
          const dist = hypot(d.x - carrier.x, d.y - carrier.y);
          if (dist >= contactR) continue;
          const closingLive =
            openField ||
            state.qbRunner ||
            !d.rush ||
            d.rush.phase === "free" ||
            dist < 1.15;
          if (!closingLive) continue;
          liveContact.set(d.id, dist);
          if (dist < bestDist) {
            bestDist = dist;
            tacklerId = d.id;
          }
        }
      }
    }

    const active = [];
    const downEase = [];
    for (const p of state.offense) {
      if (!on3d || dead || !(p.down > 0) || p.block) active.push(p);
      else if (offsets.has(p.id)) downEase.push(p);
    }
    for (const p of state.defense) {
      if (!on3d || dead || !(p.down > 0)) active.push(p);
      else if (offsets.has(p.id)) downEase.push(p);
    }

    const n = active.length;
    if (n < 2) return () => {};

    // Identify simulation-locked blocker/defender pairs during live play (both
    // 3D and 2D looks) so the separator keeps them together and eases any third
    // man around the lock rather than opening it.
    const lockedPartner = new Map();
    if (!presnap && !dead && !isRunFilm) {
      const pairLock = (a, b) => {
        if (!a || !b || a.down > 0 || b.down > 0) return;
        if (lockedPartner.has(a.id) || lockedPartner.has(b.id)) return;
        lockedPartner.set(a.id, b.id);
        lockedPartner.set(b.id, a.id);
      };
      for (const d of state.defense) {
        if (!d.rush || d.rush.phase !== "engaged" || !d.rush.blockerId || d.down > 0) continue;
        const b = state.byId && state.byId[d.rush.blockerId];
        if (b && !(b.down > 0)) pairLock(b, d);
      }
      for (const b of state.offense) {
        if (b.down > 0) continue;
        if (b.block && b.block.engaged && b.block.rusherId) {
          const d = state.byId && state.byId[b.block.rusherId];
          if (d && !(d.down > 0) && (!d.rush || d.rush.phase !== "free")) pairLock(b, d);
        }
        if (b.screenBlock && b.screenBlock.engaged) {
          const d = state.byId && state.byId[b.screenBlock.engaged];
          if (d && !(d.down > 0) && hypot(d.x - b.x, d.y - b.y) < 2.2) pairLock(b, d);
        }
      }
    }
    const indexById = new Map();
    for (let i = 0; i < n; i++) indexById.set(active[i].id, i);
    const partnerIdx = new Int32Array(n);
    for (let i = 0; i < n; i++) {
      const pid = lockedPartner.get(active[i].id);
      const pi = pid !== undefined ? indexById.get(pid) : undefined;
      partnerIdx[i] = pi !== undefined ? pi : -1;
    }
    const approachPairs = [];
    const approachIdx = new Int32Array(n).fill(-1);
    if (!presnap && !dead && !isRunFilm) {
      const seenApproach = new Set();
      const addApproach = (a, b, maxD = 2.4, coupleD = 0) => {
        if (!a || !b || a.down > 0 || b.down > 0) return;
        const ia = indexById.get(a.id);
        const ib = indexById.get(b.id);
        if (ia === undefined || ib === undefined || partnerIdx[ia] >= 0 || partnerIdx[ib] >= 0) return;
        const dist = hypot(b.x - a.x, b.y - a.y);
        if (dist > maxD) return;
        const key = ia < ib ? `${ia}:${ib}` : `${ib}:${ia}`;
        if (seenApproach.has(key)) return;
        seenApproach.add(key);
        approachPairs.push([ia, ib]);
        if (coupleD > 0 && dist <= coupleD && approachIdx[ia] < 0 && approachIdx[ib] < 0) {
          approachIdx[ia] = ib;
          approachIdx[ib] = ia;
        }
      };
      for (const d of state.defense) {
        if (!d.rush || d.rush.phase !== "approach" || !d.rush.blockerId || d.down > 0) continue;
        addApproach(state.byId && state.byId[d.rush.blockerId], d, 3.6, 2.6);
      }
      for (const b of state.offense) {
        if (b.down > 0 || !b.screenBlock || b.screenBlock.engaged || !b.screenBlock.released) continue;
        let best = null;
        let bestD = 2.4;
        for (const d of state.defense) {
          if (d.down > 0 || d.screenBlocked) continue;
          const dist = hypot(d.x - b.x, d.y - b.y);
          if (dist < bestD) {
            bestD = dist;
            best = d;
          }
        }
        if (best) addApproach(b, best);
      }
    }

    const poseTag = on3d && pose && W > 0 && H > 0
      ? `${Math.round(W)}x${Math.round(H)}:${scale}:${Math.round(pose.x * 10)},${Math.round(pose.y * 10)},${Math.round(pose.z * 10)},${Math.round(pose.ly * 10)},${Math.round(pose.fov)}`
      : `${scale}`;

    const applyDeadEase = () => {
      const step = isCut ? Infinity : 6.0 * Math.min(Math.max(0, dt || 0), 1 / 20);
      const savedX = new Array(n);
      const savedY = new Array(n);
      for (let i = 0; i < n; i++) {
        const p = active[i];
        savedX[i] = p.x;
        savedY[i] = p.y;
        if (on3d && fallers && fallers.has(p.id)) {
          offsets.delete(p.id);
          continue;
        }
        const tgt = deadTargets ? deadTargets.get(p.id) : null;
        const tx = tgt ? tgt[0] : 0;
        const ty = tgt ? tgt[1] : 0;
        const cur = offsets.get(p.id);
        let ox = cur ? cur[0] : 0;
        let oy = cur ? cur[1] : 0;
        const dx = tx - ox;
        const dy = ty - oy;
        const rem = hypot(dx, dy);
        if (rem <= step) {
          ox = tx;
          oy = ty;
        } else if (rem > 1e-6) {
          const k = step / rem;
          ox += dx * k;
          oy += dy * k;
        }
        if (Math.abs(ox) > 1e-5 || Math.abs(oy) > 1e-5) {
          offsets.set(p.id, [ox, oy]);
          p.x += ox;
          p.y += oy;
        } else {
          offsets.delete(p.id);
        }
      }
      return () => {
        for (let i = 0; i < n; i++) {
          active[i].x = savedX[i];
          active[i].y = savedY[i];
        }
      };
    };

    if (dead && deadKey === poseTag && deadTargets) {
      return applyDeadEase();
    }

    const bx = new Array(n);
    const by = new Array(n);
    const x = new Array(n);
    const y = new Array(n);
    const savedX = new Array(n);
    const savedY = new Array(n);
    const prevOx = new Float64Array(n);
    const prevOy = new Float64Array(n);
    const hadPrev = new Uint8Array(n);
    const rawDt = Math.max(0, dt || 0);
    // Bound live separator steps to their 60 Hz ceiling so stalled frames
    // (dt = 0.05..0.10 s) never inject multi-yard one-frame offset jumps.
    const stepDt = Math.min(rawDt > 0 ? rawDt : 1 / 60, 1 / 60);
    const isApproachingTrench = (p) => {
      if (presnap || dead) return false;
      if (p.rush && p.rush.phase === "approach") return true;
      if (p.block && !p.block.engaged && p.block.rusherId) {
        const r = state.byId && state.byId[p.block.rusherId];
        if (r && r.rush && r.rush.phase === "approach") return true;
      }
      return false;
    };
    const isEngagedTrench = (p) => {
      if (presnap || dead) return false;
      if (p.rush && p.rush.phase === "engaged") return true;
      if (p.block && p.block.engaged) return true;
      return false;
    };
    const freedCache = new Map();
    const freedOf = (p) => {
      if (!on3d || presnap || dead || !p) return null;
      if (freedCache.has(p.id)) return freedCache.get(p.id);
      const fs = freedState(state, p);
      freedCache.set(p.id, fs);
      return fs;
    };
    const isFreedPair = (a, b) => {
      const fa = freedOf(a);
      if (fa && ((fa.role === "rusher" && fa.blockerId === b.id) || (fa.role === "blocker" && fa.rusherId === b.id))) return true;
      const fb = freedOf(b);
      if (fb && ((fb.role === "rusher" && fb.blockerId === a.id) || (fb.role === "blocker" && fb.rusherId === a.id))) return true;
      return false;
    };
    const isFreedRole = (p) => !presnap && !dead && !!freedOf(p);
    if (presnap || dead) {
      engagedDur.clear();
      prevTrench.clear();
      releaseRem.clear();
      airBeat = 0;
      lastPhase = state.phase;
    } else {
      const dtClamped = Math.min(rawDt, 0.1);
      if (state.phase === "air") {
        if (lastPhase !== "air") airBeat = 0.25;
        else airBeat = Math.max(0, airBeat - dtClamped);
      } else {
        airBeat = 0;
      }
      lastPhase = state.phase;
      for (let i = 0; i < n; i++) {
        const p = active[i];
        const eng = isEngagedTrench(p);
        const app = !eng && isApproachingTrench(p);
        if (eng) {
          engagedDur.set(p.id, (engagedDur.get(p.id) || 0) + dtClamped);
        } else {
          engagedDur.delete(p.id);
        }
        const prev = prevTrench.get(p.id);
        const cur = eng ? "engaged" : app ? "approach" : null;
        if (cur) {
          prevTrench.set(p.id, cur);
          releaseRem.delete(p.id);
        } else {
          if (prev && !freedOf(p)) {
            releaseRem.set(p.id, prev === "engaged" ? 0.45 : 0.35);
          } else {
            const rem = (releaseRem.get(p.id) || 0) - dtClamped;
            if (rem > 1e-4) releaseRem.set(p.id, rem);
            else releaseRem.delete(p.id);
          }
          prevTrench.delete(p.id);
        }
      }
    }
    const isReleasingTrench = (p) => !presnap && !dead && (releaseRem.get(p.id) || 0) > 0;
    const isLineRole = (p) => isApproachingTrench(p) || isEngagedTrench(p) || isFreedRole(p) || isReleasingTrench(p);
    const isFreshLine = (p) => isApproachingTrench(p) || (isEngagedTrench(p) && (engagedDur.get(p.id) || 0) <= 0.4);
    // Hold settled offsets steady after the whistle so post-whistle walkers in
    // scene.js do not drift against a shrinking root offset.
    const returnStep = dead ? 0 : 4.5 * Math.min(rawDt, 1 / 60);
    const lineReturnStep = dead ? 0 : 2.0 * Math.min(rawDt, 1 / 60);

    for (let i = 0; i < n; i++) {
      const p = active[i];
      savedX[i] = p.x;
      savedY[i] = p.y;
      const ex = p.x + (p.vx || 0) * effLead;
      const ey = p.y + (p.vy || 0) * effLead;
      bx[i] = ex;
      by[i] = ey;
      const prevRaw = lastRaw.get(p.id);
      const jumped = !!(prevRaw && hypot(ex - prevRaw[0], ey - prevRaw[1]) > 1.5);
      const prev = jumped ? null : offsets.get(p.id);
      if (prevRaw && !jumped) {
        hadPrev[i] = 1;
        prevOx[i] = prev ? prev[0] : 0;
        prevOy[i] = prev ? prev[1] : 0;
      }
      if (fallers && fallers.has(p.id)) {
        x[i] = ex;
        y[i] = ey;
        continue;
      }
      let ox = prev ? prev[0] : 0;
      let oy = prev ? prev[1] : 0;
      const mag = hypot(ox, oy);
      let rStep = on3d && !presnap && isFreshLine(p) ? lineReturnStep : returnStep;
      if (mag > 1e-5 && rStep > 0) {
        if (on3d && airBeat > 0 && freedOf(p)?.role === "rusher") {
          // On the throw deceleration beat, keep forward offset unwind along velocity
          // untouched, zero any backward component opposing travel, and cap sideways
          // unwind so sep.apply never hitches or reverses a freed rusher against a
          // third lineman as he slows.
          const vx = p.vx || 0;
          const vy = p.vy || 0;
          const spd = hypot(vx, vy);
          if (spd > 0.1) {
            const k = Math.min(rStep, mag) / mag;
            const dx = -ox * k;
            const dy = -oy * k;
            const ux = vx / spd;
            const uy = vy / spd;
            const along = dx * ux + dy * uy;
            const fwd = Math.max(0, along);
            let px = dx - along * ux;
            let py = dy - along * uy;
            const pm = hypot(px, py);
            const sideCap = 0.10 * spd * stepDt;
            if (pm > sideCap) {
              const s = sideCap / pm;
              px *= s;
              py *= s;
            }
            ox += fwd * ux + px;
            oy += fwd * uy + py;
          }
        } else if (mag <= rStep) {
          ox = 0;
          oy = 0;
        } else {
          const k = (mag - rStep) / mag;
          ox *= k;
          oy *= k;
        }
      }
      const easeOffsetTo = (tx, ty) => {
        if (cut) {
          ox = tx;
          oy = ty;
          return;
        }
        const bx0 = prev ? prev[0] : 0;
        const by0 = prev ? prev[1] : 0;
        const maxPull = 18 * stepDt;
        const pdx = tx - bx0;
        const pdy = ty - by0;
        const pm = hypot(pdx, pdy);
        if (pm > maxPull) {
          const pk = maxPull / pm;
          ox = bx0 + pdx * pk;
          oy = by0 + pdy * pk;
        } else {
          ox = tx;
          oy = ty;
        }
      };
      if (on3d && !presnap && !dead && p.id === carrierId && p.id !== airTargetId) {
        easeOffsetTo(0, 0);
      } else if (on3d && !presnap && !dead && p.id === airTargetId) {
        const keep = clamp((airRemain - 0.12) / 0.33, 0, 1);
        easeOffsetTo(ox * keep, oy * keep);
      } else if (on3d && !presnap && !dead && p.id === tacklerId && liveContact.has(p.id)) {
        // Ease the closing primary tackler onto exact simulation coordinates over a
        // few frames before contact so tacklePlan/tackleCarry/inFront see true impact
        // geometry without snapping a secondary defender across the tackler.
        const dist = liveContact.get(p.id);
        const keep = clamp((dist - 1.25) / 1.0, 0, 1);
        easeOffsetTo(ox * keep, oy * keep);
      }
      x[i] = ex + ox;
      y[i] = ey + oy;
    }

    const clampPlayer = (i) => {
      const p = active[i];
      x[i] = clamp(x[i], Math.min(1, bx[i]), Math.max(FIELD_WIDTH - 1, bx[i]));
      if (presnap) {
        if (p.side === "O") y[i] = Math.min(y[i], state.los - (p.pos === "OL" ? 0.02 : 0.35));
        else y[i] = Math.max(y[i], state.los + 0.35);
      }
      const dx = x[i] - bx[i];
      const dy = y[i] - by[i];
      const d = hypot(dx, dy);
      const maxOff = dead && on3d ? 3.2 : p.id === moverId ? 2.2 : 1.75;
      if (d > maxOff) {
        const k = maxOff / d;
        x[i] = bx[i] + dx * k;
        y[i] = by[i] + dy * k;
      }
    };

    const isTackleLocked = (p) => {
      if (fallers && fallers.has(p.id)) return true;
      if (on3d && !presnap && !dead) {
        if (p.id === carrierId) return true;
        if (p.id === tacklerId) return true;
        if (liveContact.has(p.id) && liveContact.get(p.id) < 1.25) return true;
      }
      return false;
    };

    // Close any pre-engagement differential offset between a locked (or closely
    // approaching) block pair smoothly without moving a tackle-locked man.
    if (!presnap && !dead) {
      const closePair = (i, j, step) => {
        const iLock = isTackleLocked(active[i]);
        const jLock = isTackleLocked(active[j]);
        if (iLock && jLock) return;
        const oix = x[i] - bx[i];
        const oiy = y[i] - by[i];
        const ojx = x[j] - bx[j];
        const ojy = y[j] - by[j];
        const ddx = ojx - oix;
        const ddy = ojy - oiy;
        const dist = hypot(ddx, ddy);
        if (dist <= 1e-5) return;
        if (iLock) {
          const move = Math.min(dist, step);
          const k = move / dist;
          x[j] -= ddx * k;
          y[j] -= ddy * k;
          clampPlayer(j);
        } else if (jLock) {
          const move = Math.min(dist, step);
          const k = move / dist;
          x[i] += ddx * k;
          y[i] += ddy * k;
          clampPlayer(i);
        } else {
          const half = dist * 0.5;
          const move = Math.min(half, step);
          const k = move / dist;
          x[i] += ddx * k;
          y[i] += ddy * k;
          x[j] -= ddx * k;
          y[j] -= ddy * k;
          clampPlayer(i);
          clampPlayer(j);
        }
      };
      const pairClose = cut ? Infinity : 22 * stepDt;
      const linePairClose = cut ? Infinity : 3.5 * stepDt;
      const settledPairClose = cut ? Infinity : 8.0 * stepDt;
      for (let i = 0; i < n; i++) {
        const j = partnerIdx[i];
        if (j <= i) continue;
        const step = !on3d
          ? pairClose
          : isFreshLine(active[i]) || isFreshLine(active[j])
            ? linePairClose
            : isLineRole(active[i]) || isLineRole(active[j])
              ? settledPairClose
              : pairClose;
        closePair(i, j, step);
      }
      const approachClose = cut ? Infinity : 3.5 * stepDt;
      for (const [ia, ib] of approachPairs) {
        if (hypot(x[ib] - x[ia], y[ib] - y[ia]) > hypot(bx[ib] - bx[ia], by[ib] - by[ia]) + 0.02) {
          closePair(ia, ib, approachClose);
        }
      }
    }

    // Smoothly swing inverted free pairs around their clearance circle so two
    // men who have already passed each other in the simulation do not stay drawn
    // on the wrong sides, without teleporting them or opening a locked block.
    if (!presnap && !dead && !cut) {
      const swingStep = 20 * stepDt;
      const swX = new Float64Array(n);
      const swY = new Float64Array(n);
      for (let i = 0; i < n; i++) {
        const a = active[i];
        const aLock = isTackleLocked(a);
        const aBlock = partnerIdx[i] >= 0;
        const aLine = isLineRole(a);
        for (let j = i + 1; j < n; j++) {
          if (partnerIdx[i] === j) continue;
          const b = active[j];
          if (a.id === carrierId || b.id === carrierId) continue;
          if (on3d && isFreedPair(a, b)) continue;
          const bLock = isTackleLocked(b);
          const bBlock = partnerIdx[j] >= 0;
          const bLine = isLineRole(b);
          if ((aLock || aBlock || aLine) && (bLock || bBlock || bLine)) continue;
          const rdx = bx[j] - bx[i];
          const rdy = by[j] - by[i];
          const rawD = hypot(rdx, rdy);
          if (rawD < 0.25) continue;
          const dx = x[j] - x[i];
          const dy = y[j] - y[i];
          if (dx * rdx + dy * rdy >= 0) continue;
          const minD = (bodyGirth(a) + bodyGirth(b)) * scale + 0.02;
          const d = hypot(dx, dy);
          if (d >= minD + 1.4) continue;
          const rx = rdx / rawD;
          const ry = rdy / rawD;
          const cross = rx * dy - ry * dx;
          const side = Math.abs(cross) > 0.04 ? (cross > 0 ? 1 : -1) : a.id < b.id ? 1 : -1;
          const px = -ry * side;
          const py = rx * side;
          const R = Math.max(d, minD);
          const invD = 1 / Math.max(d, 1e-4);
          const c0 = d > 1e-4 ? clamp((dx * rx + dy * ry) * invD, -1, 1) : -1;
          const s0 = d > 1e-4 ? clamp((dx * px + dy * py) * invD, 0, 1) : 0;
          const theta = atan2(s0, c0);
          const thetaNew = Math.max(0, theta - swingStep / Math.max(0.5, R));
          const tx = R * (rx * cos(thetaNew) + px * sin(thetaNew));
          const ty = R * (ry * cos(thetaNew) + py * sin(thetaNew));
          const mvx = tx - dx;
          const mvy = ty - dy;
          const wa = aLock || aBlock || aLine ? 0 : bLock || bBlock || bLine ? 1 : 0.5;
          const wb = 1 - wa;
          if (wa > 0) {
            swX[i] -= mvx * wa;
            swY[i] -= mvy * wa;
          }
          if (wb > 0) {
            swX[j] += mvx * wb;
            swY[j] += mvy * wb;
          }
        }
      }
      for (let i = 0; i < n; i++) {
        const sm = hypot(swX[i], swY[i]);
        if (sm <= 1e-5) continue;
        const k = sm > swingStep ? swingStep / sm : 1;
        x[i] += swX[i] * k;
        y[i] += swY[i] * k;
        clampPlayer(i);
      }
    }

    const separateBodies = (maxPasses) => {
      for (let pass = 0; pass < maxPasses; pass++) {
        let moved = false;
        for (let i = 0; i < n; i++) {
          const a = active[i];
          for (let j = i + 1; j < n; j++) {
            const b = active[j];
            if (isUnderCenterQbCenter(state, a, b, bx[i], by[i], bx[j], by[j])) continue;
            if (deadFallers && deadFallers.has(a.id) && deadFallers.has(b.id)) continue;
            const sameLock = !presnap && !dead && partnerIdx[i] === j;
            // Match scene.js's `bodiesApart * figScale` (plus a small sway cushion
            // for pre-snap defenders and breathing room for dead-ball defender tags).
            // Cap engaged trench locks at 1.08x when portrait figScale (> 1.25)
            // would otherwise compound motion.js's own JOLT.minPair scaling.
            const lockScale = on3d && sameLock && scale > 1.25 ? 1.08 : scale;
            let minD =
              (bodyGirth(a) + bodyGirth(b)) * lockScale +
              (on3d && sameLock && scale > 1.25 ? 0 : 0.02);
            if (on3d && !presnap && !dead) {
              // Let a closing tackler stay on his true path into the ball carrier.
              if ((a.id === carrierId && liveContact.has(b.id)) || (b.id === carrierId && liveContact.has(a.id))) continue;
              // Let scene.js's freed-rusher / beaten-blocker step-aside own that single pair.
              if (isFreedPair(a, b)) continue;
            }
            if (presnap && a.side === "D" && b.side === "D") minD += 0.08;
            if (on3d && dead && a.side === "D" && b.side === "D") minD = Math.max(minD + 0.28, 1.38);

            let dx = x[j] - x[i];
            let dy = y[j] - y[i];
            let d = hypot(dx, dy);
            if (d >= minD) continue;
            moved = true;

            // Pair weights: keep stationary offense anchored when the motion man
            // crosses behind them, and keep the tackle pair / ball carrier / locked
            // block pairs anchored while easing any third man around them.
            let wa = 0.5;
            let wb = 0.5;
            const aLocked = isTackleLocked(a);
            const bLocked = isTackleLocked(b);
            const aFreed = on3d && !presnap && !dead && !!freedOf(a);
            const bFreed = on3d && !presnap && !dead && !!freedOf(b);
            const aEngPartner = !presnap && !dead ? partnerIdx[i] : -1;
            const bEngPartner = !presnap && !dead ? partnerIdx[j] : -1;
            const aAppPartner = !presnap && !dead && aEngPartner < 0 ? approachIdx[i] : -1;
            const bAppPartner = !presnap && !dead && bEngPartner < 0 ? approachIdx[j] : -1;
            const aPartner = aEngPartner >= 0 ? aEngPartner : aAppPartner;
            const bPartner = bEngPartner >= 0 ? bEngPartner : bAppPartner;
            const samePair = aPartner === j;
            const aBlockLocked = aEngPartner >= 0;
            const bBlockLocked = bEngPartner >= 0;
            let moveUnitA = false;
            let moveUnitB = false;
            if (aLocked && bLocked) {
              if (a.id === tacklerId && b.id !== carrierId) {
                wa = 0;
                wb = 1;
              } else if (b.id === tacklerId && a.id !== carrierId) {
                wa = 1;
                wb = 0;
              } else {
                continue;
              }
            } else if (aLocked || bLocked) {
              const paLocked = aPartner >= 0 && isTackleLocked(active[aPartner]);
              const pbLocked = bPartner >= 0 && isTackleLocked(active[bPartner]);
              wa = aLocked ? 0 : 1;
              wb = 1 - wa;
              if (wa > 0 && aBlockLocked && !paLocked) moveUnitA = true;
              if (wb > 0 && bBlockLocked && !pbLocked) moveUnitB = true;
            } else if (aFreed !== bFreed) {
              const paLocked = aPartner >= 0 && isTackleLocked(active[aPartner]);
              const pbLocked = bPartner >= 0 && isTackleLocked(active[bPartner]);
              wa = aFreed ? 0 : 1;
              wb = 1 - wa;
              if (wa > 0 && aBlockLocked && !paLocked) moveUnitA = true;
              if (wb > 0 && bBlockLocked && !pbLocked) moveUnitB = true;
            } else if (aFreed && bFreed) {
              wa = 0.5;
              wb = 0.5;
            } else if (!samePair && (aBlockLocked || bBlockLocked)) {
              const paLocked = aBlockLocked && isTackleLocked(active[aEngPartner]);
              const pbLocked = bBlockLocked && isTackleLocked(active[bEngPartner]);
              if (aBlockLocked && !bBlockLocked) {
                wa = paLocked ? 0 : bAppPartner >= 0 ? 0.5 : 0.15;
                wb = 1 - wa;
                moveUnitA = wa > 0;
              } else if (!aBlockLocked && bBlockLocked) {
                wb = pbLocked ? 0 : aAppPartner >= 0 ? 0.5 : 0.15;
                wa = 1 - wb;
                moveUnitB = wb > 0;
              } else {
                if (paLocked && pbLocked) continue;
                wa = paLocked ? 0 : pbLocked ? 1 : 0.5;
                wb = 1 - wa;
                moveUnitA = wa > 0;
                moveUnitB = wb > 0;
              }
            } else if (presnap && moverId) {
              if (a.id === moverId && b.side === "O") {
                wa = 1;
                wb = 0;
              } else if (b.id === moverId && a.side === "O") {
                wa = 0;
                wb = 1;
              }
            } else if (presnap && a.side === "D" && b.side === "D") {
              const va = hypot(a.vx || 0, a.vy || 0);
              const vb = hypot(b.vx || 0, b.vy || 0);
              wa = clamp(0.5 + (va - vb) * 0.12, 0.15, 0.85);
              wb = 1 - wa;
            } else if (carrierId) {
              if (a.id === carrierId && b.id !== carrierId) {
                wa = isRunFilm ? 0 : 0.15;
                wb = 1 - wa;
              } else if (b.id === carrierId && a.id !== carrierId) {
                wb = isRunFilm ? 0 : 0.15;
                wa = 1 - wb;
              }
            }

            let ux;
            let uy;
            let gap = (minD - d) * 1.02;
            const rdx = bx[j] - bx[i];
            const rdy = by[j] - by[i];
            const rawD = hypot(rdx, rdy);
            if (presnap && ((a.id === moverId && b.side === "O") || (b.id === moverId && a.side === "O"))) {
              // Bias the motion man cleanly behind (-y) the QB/tackle box rather
              // than popping forward into the neutral zone.
              const moverIsA = a.id === moverId;
              const mdx = moverIsA ? x[i] - x[j] : x[j] - x[i];
              let mdy = moverIsA ? y[i] - y[j] : y[j] - y[i];
              if (mdy > -0.25) mdy = -Math.max(0.35, minD - d);
              const md = hypot(mdx, mdy) || 1;
              const mux = mdx / md;
              const muy = mdy / md;
              ux = moverIsA ? -mux : mux;
              uy = moverIsA ? -muy : muy;
            } else if (!presnap && (cut || (dead && on3d)) && !sameLock && rawD >= 0.25 && dx * rdx + dy * rdy < 0 && a.id !== carrierId && b.id !== carrierId) {
              // On a cut or dead-ball re-solve, never let a warm-start offset keep
              // two free men inverted after they have already passed each other.
              ux = rdx / rawD;
              uy = rdy / rawD;
              gap = (minD + d) * 1.02;
            } else if (!presnap && !dead && Math.abs(dx) < 0.14 && (a.vy || 0) * (b.vy || 0) < -1.0) {
              // Two players passing head-on on the same x-line (e.g. QB dropping
              // past an I-form fullback stepping up) slip shoulder-to-shoulder.
              const sign = a.id < b.id ? 1 : -1;
              ux = sign;
              uy = 0;
            } else if (d < 0.04) {
              // Deterministic cross-axis break so crossing LBs step cleanly past each other.
              const sign = a.id < b.id ? 1 : -1;
              if (presnap && a.side === "D" && b.side === "D") {
                ux = 0.25 * sign;
                uy = 0.968 * sign;
              } else {
                ux = sign;
                uy = 0;
              }
            } else {
              ux = dx / d;
              uy = dy / d;
            }

            const shiftUnit = (idx, pIdx, sx, sy) => {
              const ox0 = x[idx];
              const oy0 = y[idx];
              x[idx] += sx;
              y[idx] += sy;
              clampPlayer(idx);
              const ax = x[idx] - ox0;
              const ay = y[idx] - oy0;
              const px0 = x[pIdx];
              const py0 = y[pIdx];
              x[pIdx] += ax;
              y[pIdx] += ay;
              clampPlayer(pIdx);
              x[idx] = ox0 + (x[pIdx] - px0);
              y[idx] = oy0 + (y[pIdx] - py0);
            };
            if (wa > 0) {
              const sx = -ux * gap * wa;
              const sy = -uy * gap * wa;
              const appCoupleA =
                !samePair &&
                aAppPartner >= 0 &&
                !isTackleLocked(active[aAppPartner]) &&
                hypot(x[aAppPartner] - (x[i] + sx), y[aAppPartner] - (y[i] + sy)) >
                  Math.max(hypot(bx[aAppPartner] - bx[i], by[aAppPartner] - by[i]) + 0.1, 1.35);
              if (moveUnitA || appCoupleA) shiftUnit(i, aPartner, sx, sy);
              else {
                x[i] += sx;
                y[i] += sy;
                clampPlayer(i);
              }
            }
            if (wb > 0) {
              const sx = ux * gap * wb;
              const sy = uy * gap * wb;
              const appCoupleB =
                !samePair &&
                bAppPartner >= 0 &&
                !isTackleLocked(active[bAppPartner]) &&
                hypot(x[bAppPartner] - (x[j] + sx), y[bAppPartner] - (y[j] + sy)) >
                  Math.max(hypot(bx[bAppPartner] - bx[j], by[bAppPartner] - by[j]) + 0.1, 1.35);
              if (moveUnitB || appCoupleB) shiftUnit(j, bPartner, sx, sy);
              else {
                x[j] += sx;
                y[j] += sy;
                clampPlayer(j);
              }
            }
          }
        }
        if (!moved) break;
      }
    };

    separateBodies(10);

    // Bound per-frame separator offset change on every consecutive live frame so
    // no multi-body squeeze or tackle-contact handoff jumps anyone a yard in one
    // frame, while scaling locked pairs identically and keeping active linemen
    // at realistic man speeds so createApart's contact filter sees real motion.
    if (!presnap && !dead && !cut) {
      const maxDelta = 27 * stepDt;
      const lineMaxDelta = 3.5 * stepDt;
      const settledLineMaxDelta = 8.0 * stepDt;
      const capFor = (p) => {
        if (!on3d || !isLineRole(p)) return maxDelta;
        if (p.id === tacklerId && liveContact.has(p.id)) return maxDelta;
        return isFreshLine(p) ? lineMaxDelta : settledLineMaxDelta;
      };
      for (let i = 0; i < n; i++) {
        if (!hadPrev[i]) continue;
        const ap = approachIdx[i];
        const appJ =
          partnerIdx[i] < 0 &&
          ap >= 0 &&
          hypot(x[ap] - x[i], y[ap] - y[i]) > Math.max(hypot(bx[ap] - bx[i], by[ap] - by[i]) + 0.1, 1.35)
            ? ap
            : -1;
        const j = partnerIdx[i] >= 0 ? partnerIdx[i] : appJ;
        if (j >= 0 && j < i) continue;
        if (j > i && hadPrev[j]) {
          const pairClosing =
            (active[i].id === tacklerId && liveContact.has(active[i].id)) ||
            (active[j].id === tacklerId && liveContact.has(active[j].id));
          const lim = pairClosing ? maxDelta : Math.min(capFor(active[i]), capFor(active[j]));
          const dxi = (x[i] - bx[i]) - prevOx[i];
          const dyi = (y[i] - by[i]) - prevOy[i];
          const dxj = (x[j] - bx[j]) - prevOx[j];
          const dyj = (y[j] - by[j]) - prevOy[j];
          const m = Math.max(hypot(dxi, dyi), hypot(dxj, dyj));
          if (m > lim) {
            const k = lim / m;
            x[i] = bx[i] + prevOx[i] + dxi * k;
            y[i] = by[i] + prevOy[i] + dyi * k;
            x[j] = bx[j] + prevOx[j] + dxj * k;
            y[j] = by[j] + prevOy[j] + dyj * k;
          }
        } else {
          const lim = capFor(active[i]);
          let dxi = (x[i] - bx[i]) - prevOx[i];
          let dyi = (y[i] - by[i]) - prevOy[i];
          if (on3d && airBeat > 0 && freedOf(active[i])?.role === "rusher") {
            const vx = active[i].vx || 0;
            const vy = active[i].vy || 0;
            const spd = hypot(vx, vy);
            if (spd > 0.1) {
              const ux = vx / spd;
              const uy = vy / spd;
              const along = dxi * ux + dyi * uy;
              const maxBack = 0.15 * spd * stepDt;
              if (along < -maxBack) {
                const trim = -maxBack - along;
                dxi += ux * trim;
                dyi += uy * trim;
                x[i] = bx[i] + prevOx[i] + dxi;
                y[i] = by[i] + prevOy[i] + dyi;
              }
            }
          }
          const m = hypot(dxi, dyi);
          if (m > lim) {
            const k = lim / m;
            x[i] = bx[i] + prevOx[i] + dxi * k;
            y[i] = by[i] + prevOy[i] + dyi * k;
          }
        }
      }
    }

    // Space post-whistle defender tags strictly by where they land on screen so
    // defenders at different depths (e.g. FS behind CB near a sideline) never sit flush,
    // without moving any defender involved in the tackle (`fallers`).
    if (on3d && dead && pose && W > 0 && H > 0) {
      const basis = poseBasis(pose, W / Math.max(1, H));
      const headZ = 2.0 * scale + 0.2;
      const defIdx = [];
      for (let i = 0; i < n; i++) if (active[i].side === "D") defIdx.push(i);
      const minTagDx = 46;
      const tagOverlapY = 30;
      for (let pass = 0; pass < 12; pass++) {
        let moved = false;
        for (let ai = 0; ai < defIdx.length; ai++) {
          const i = defIdx[ai];
          const iFell = !!(fallers && fallers.has(active[i].id));
          for (let bi = ai + 1; bi < defIdx.length; bi++) {
            const j = defIdx[bi];
            const jFell = !!(fallers && fallers.has(active[j].id));
            if (iFell && jFell) continue;
            const pi = projectNorm(basis, x[i], y[i], headZ);
            const pj = projectNorm(basis, x[j], y[j], headZ);
            if (!pi || !pj) continue;
            if (Math.abs(pj.y - pi.y) * H >= tagOverlapY) continue;
            const sx = (pj.x - pi.x) * W;
            const absSx = Math.abs(sx);
            if (absSx >= minTagDx) continue;
            const di = (x[i] - pose.x) * basis.F[0] + (y[i] - pose.y) * basis.F[1] + (headZ - pose.z) * basis.F[2];
            const dj = (x[j] - pose.x) * basis.F[0] + (y[j] - pose.y) * basis.F[1] + (headZ - pose.z) * basis.F[2];
            if (di < 0.4 || dj < 0.4) continue;
            const ppi = W / (2 * di * basis.tanHalf * basis.aspect);
            const ppj = W / (2 * dj * basis.tanHalf * basis.aspect);
            const needPx = minTagDx - absSx + 2;
            const dir = absSx > 0.5 ? (sx > 0 ? 1 : -1) : active[i].id < active[j].id ? 1 : -1;
            const xi0 = x[i];
            const yi0 = y[i];
            const xj0 = x[j];
            const yj0 = y[j];
            const shareI = iFell ? 0 : jFell ? 1 : 0.5;
            const shareJ = jFell ? 0 : iFell ? 1 : 0.5;
            if (shareI > 0) {
              const shiftI = (needPx * shareI) / Math.max(8, ppi);
              x[i] -= basis.R[0] * dir * shiftI;
              y[i] -= basis.R[1] * dir * shiftI;
              clampPlayer(i);
            }
            if (shareJ > 0) {
              const shiftJ = (needPx * shareJ) / Math.max(8, ppj);
              x[j] += basis.R[0] * dir * shiftJ;
              y[j] += basis.R[1] * dir * shiftJ;
              clampPlayer(j);
            }
            // If one defender hit the sideline or maxOff clamp, give the remaining
            // pixel shift to the unconstrained non-faller partner so tags still clear on screen.
            if (!iFell && !jFell) {
              const gotI = (-(x[i] - xi0) * basis.R[0] - (y[i] - yi0) * basis.R[1]) * dir * ppi;
              const gotJ = ((x[j] - xj0) * basis.R[0] + (y[j] - yj0) * basis.R[1]) * dir * ppj;
              const remPx = needPx - (gotI + gotJ);
              if (remPx > 1) {
                if (gotI < needPx * 0.45) {
                  const extraJ = remPx / Math.max(8, ppj);
                  x[j] += basis.R[0] * dir * extraJ;
                  y[j] += basis.R[1] * dir * extraJ;
                  clampPlayer(j);
                } else if (gotJ < needPx * 0.45) {
                  const extraI = remPx / Math.max(8, ppi);
                  x[i] -= basis.R[0] * dir * extraI;
                  y[i] -= basis.R[1] * dir * extraI;
                  clampPlayer(i);
                }
              }
            }
            if (hypot(x[i] - xi0, y[i] - yi0) > 1e-4 || hypot(x[j] - xj0, y[j] - yj0) > 1e-4) moved = true;
          }
        }
        if (!moved) break;
        separateBodies(3);
      }
    }

    if (dead) {
      deadTargets = new Map();
      lastRaw.clear();
      for (let i = 0; i < n; i++) {
        const p = active[i];
        lastRaw.set(p.id, [bx[i], by[i]]);
        if (fallers && fallers.has(p.id)) continue;
        const ox = x[i] - bx[i];
        const oy = y[i] - by[i];
        if (Math.abs(ox) > 1e-5 || Math.abs(oy) > 1e-5) deadTargets.set(p.id, [ox, oy]);
      }
      deadKey = poseTag;
      return applyDeadEase();
    }

    const downSaved = [];
    if (!presnap && !dead && !cut && downEase.length) {
      const downStep = 12 * stepDt;
      for (const p of downEase) {
        const prev = offsets.get(p.id);
        if (!prev) continue;
        let ox = prev[0];
        let oy = prev[1];
        const mag = hypot(ox, oy);
        if (mag <= downStep) {
          ox = 0;
          oy = 0;
        } else {
          const k = (mag - downStep) / mag;
          ox *= k;
          oy *= k;
        }
        downSaved.push([p, p.x, p.y, ox, oy]);
      }
    }

    offsets.clear();
    lastRaw.clear();
    for (let i = 0; i < n; i++) {
      const p = active[i];
      lastRaw.set(p.id, [bx[i], by[i]]);
      const ox = x[i] - bx[i];
      const oy = y[i] - by[i];
      if (Math.abs(ox) > 1e-5 || Math.abs(oy) > 1e-5) offsets.set(p.id, [ox, oy]);
      p.x = x[i] - (p.vx || 0) * effLead;
      p.y = y[i] - (p.vy || 0) * effLead;
    }
    for (const [p, sx, sy, ox, oy] of downSaved) {
      lastRaw.set(p.id, [sx, sy]);
      if (Math.abs(ox) > 1e-5 || Math.abs(oy) > 1e-5) {
        offsets.set(p.id, [ox, oy]);
        p.x = sx + ox;
        p.y = sy + oy;
      }
    }

    return () => {
      for (let i = 0; i < n; i++) {
        active[i].x = savedX[i];
        active[i].y = savedY[i];
      }
      for (const [p, sx, sy] of downSaved) {
        p.x = sx;
        p.y = sy;
      }
    };
  }

  return { apply, clear };
}

// Compute display read numbers for pass plays so every read listed in Draw Up
// Column 3 (such as `4 RB` unlocked onto checkdown on PA Drift) gets its
// matching read badge and route color on the field without inventing extra
// read numbers on named Play Sheet concepts.
export function displayReadMap(state, call) {
  const map = new Map();
  if (!state) return map;
  const play = call ? playOf(call) : state.hc && state.hc.play;
  if (play && isRun(play)) return map;

  let maxRead = 0;
  const byRole = {};
  for (const p of state.offense) {
    if (p.pos === "OL" || p.pos === "QB") continue;
    if (p.role) byRole[p.role] = p;
    if (p.readNum) {
      map.set(p.id, p.readNum);
      if (p.readNum > maxRead) maxRead = p.readNum;
    }
  }

  if (call && isCustomCall(call)) {
    const order = effectiveCustomPlan(call).reads;
    const seen = new Set();
    for (const role of order) {
      if (seen.has(role)) continue;
      seen.add(role);
      const p = byRole[role];
      if (!p || map.has(p.id)) continue;
      if (!p.routeKey || NON_READ_ROUTES.has(p.routeKey)) continue;
      maxRead += 1;
      map.set(p.id, maxRead);
    }
  }
  return map;
}

// Normalized [0..1] screen projection for a candidate pose { x, y, z, lx, ly, lz, fov }.
// Uses qb/js/sim/math.js sin/cos and exact sqrt so hc-sim.test.js's determinism scan stays green.
function poseBasis(pose, aspect) {
  const fx = pose.lx - pose.x;
  const fy = pose.ly - pose.y;
  const fz = pose.lz - pose.z;
  const fl = Math.sqrt(fx * fx + fy * fy + fz * fz) || 1;
  const F = [fx / fl, fy / fl, fz / fl];
  const rl = Math.sqrt(F[0] * F[0] + F[1] * F[1]) || 1;
  const R = [F[1] / rl, -F[0] / rl, 0];
  const U = [R[1] * F[2] - R[2] * F[1], R[2] * F[0] - R[0] * F[2], R[0] * F[1] - R[1] * F[0]];
  const half = (pose.fov * Math.PI) / 360;
  const tanHalf = sin(half) / cos(half);
  return { pose, F, R, U, tanHalf, aspect };
}

function projectNorm(b, x, y, z) {
  const dx = x - b.pose.x;
  const dy = y - b.pose.y;
  const dz = z - b.pose.z;
  const depth = dx * b.F[0] + dy * b.F[1] + dz * b.F[2];
  if (depth < 0.4) return null;
  const cx = dx * b.R[0] + dy * b.R[1] + dz * b.R[2];
  const cy = dx * b.U[0] + dy * b.U[1] + dz * b.U[2];
  return {
    x: 0.5 + cx / (2 * depth * b.tanHalf * b.aspect),
    y: 0.5 - cy / (2 * depth * b.tanHalf),
  };
}

function sheetPoints(state, routes, isRunPlay) {
  const all = [...state.offense, ...state.defense];
  const pts = all.map((p) => [p.x, p.y]);
  let x0 = Infinity;
  let x1 = -Infinity;
  for (const [x] of pts) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
  }
  const xa = Math.max(1, x0 - 2);
  const xb = Math.min(FIELD_WIDTH - 1, x1 + 2);
  pts.push([xa, state.los], [xb, state.los]);
  if (routes) {
    for (const r of routes) {
      if (r.block) continue;
      const cap = r.readNum ? 4 : 3;
      for (const q of r.pts.slice(0, cap)) {
        pts.push([Math.max(xa - 1, Math.min(xb + 1, q.x)), Math.min(q.y, state.los + 12)]);
      }
    }
  } else if (isRunPlay) {
    pts.push([state.ballX, state.los + 6.5]);
  }
  return pts;
}

// What has to stay in the post-play result shot: every defender (so no edge CB,
// FS or DT leaves the frame), the ball spot / carrier / target, and the active
// offensive players around the play — all framed cleanly above `.hc-result`.
export function deadPoints(state) {
  const focus =
    (state.carrier && state.byId && state.byId[state.carrier]) ||
    (state.ball && state.ball.target) ||
    state.qb ||
    { x: state.ballX, y: state.los };
  const pts = [];
  for (const d of state.defense) pts.push([d.x, d.y]);
  for (const o of state.offense) {
    if (o.id === state.carrier || o.role === "qb" || hypot(o.x - focus.x, o.y - focus.y) <= 24) {
      pts.push([o.x, o.y]);
    }
  }
  if (state.ball && Number.isFinite(state.ball.x) && Number.isFinite(state.ball.y)) {
    pts.push([state.ball.x, state.ball.y]);
  }
  const fallers = state.result ? whoFalls(state) : null;
  if (fallers && fallers.size) {
    for (const id of fallers) {
      const p =
        (state.byId && state.byId[id]) ||
        state.offense.find((q) => q.id === id) ||
        state.defense.find((q) => q.id === id);
      if (!p) continue;
      pts.push([p.x, p.y - 2.6], [p.x - 1.2, p.y - 1.4], [p.x + 1.2, p.y - 1.4]);
    }
  }
  if (!pts.length) return [[state.ballX, state.los]];
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  // Small horizontal margin keeps edge defenders' shoulders and labels off the viewport border.
  const midY = (y0 + y1) * 0.5;
  pts.push([Math.max(0.5, x0 - 1.8), midY], [Math.min(FIELD_WIDTH - 0.5, x1 + 1.8), midY]);
  return pts;
}

function extentOf(pose, aspect, pts, headZ) {
  const b = poseBasis(pose, aspect);
  let a = Infinity;
  let bx = -Infinity;
  let top = Infinity;
  let bottom = -Infinity;
  for (const [x, y] of pts) {
    const g = projectNorm(b, x, y, 0);
    const t = projectNorm(b, x, y, headZ);
    if (!g || !t) return null;
    if (g.x < a) a = g.x;
    if (t.x < a) a = t.x;
    if (g.x > bx) bx = g.x;
    if (t.x > bx) bx = t.x;
    if (t.y < top) top = t.y;
    if (g.y > bottom) bottom = g.y;
  }
  return { a, b: bx, top, bottom };
}

function fitBand(pts, { aspect, fov, elev, headZ, minD, maxD, safe, bounded }) {
  let x0 = Infinity;
  let x1 = -Infinity;
  let y0 = Infinity;
  let y1 = -Infinity;
  for (const [x, y] of pts) {
    if (x < x0) x0 = x;
    if (x > x1) x1 = x;
    if (y < y0) y0 = y;
    if (y > y1) y1 = y;
  }
  let cx = Math.max(2, Math.min(FIELD_WIDTH - 2, (x0 + x1) / 2));
  let ly = (y0 + y1) / 2;
  const cosE = cos(elev);
  const sinE = sin(elev);
  const make = (D) => ({ x: cx, y: ly - D * cosE, z: D * sinE, lx: cx, ly, lz: 0, fov });
  const fits = (D) => {
    const e = extentOf(make(D), aspect, pts, headZ);
    return !!(e && e.a >= safe.left && e.b <= safe.right && e.top >= safe.top && e.bottom <= safe.bottom);
  };
  const allowed = (D) => !bounded || inStadium(ly - D * cosE, D * sinE);

  let D = maxD;
  let ok = false;
  const spanX = Math.max(12, x1 - x0);
  const spanY = Math.max(10, y1 - y0);
  const wantX = (safe.left + safe.right) / 2;
  const wantY = (safe.top + safe.bottom) / 2;

  for (let pass = 0; pass < 6; pass++) {
    let lo = minD;
    let hi = maxD;
    const fit = fits(hi);
    if (fit) {
      if (fits(lo)) hi = lo;
      else {
        for (let i = 0; i < 16; i++) {
          const mid = (lo + hi) / 2;
          if (fits(mid)) hi = mid;
          else lo = mid;
        }
      }
    }
    D = hi;
    ok = fit && allowed(D);
    if (!ok) {
      let far = -1;
      if (fit) for (let d = D; d <= maxD && far < 0; d += 1) if (allowed(d)) far = d;
      if (far >= 0) {
        D = far;
        ok = true;
      } else {
        while (D > minD && !allowed(D)) D -= 1;
        D = Math.max(minD, D);
      }
    }
    const e = extentOf(make(D), aspect, pts, headZ);
    if (!e) break;
    const offY = (e.top + e.bottom) / 2 - wantY;
    const offX = (e.a + e.b) / 2 - wantX;
    if (Math.abs(offY) < 0.008 && Math.abs(offX) < 0.008) break;
    const fracY = Math.max(0.08, e.bottom - e.top);
    const fracX = Math.max(0.08, e.b - e.a);
    ly -= (offY / fracY) * spanY * 0.72;
    cx += (offX / fracX) * spanX * 0.72;
  }
  return { ...make(D), ok };
}

function fitSheetGoal(cam, state, routes, isRunPlay, aspect, safe, figScale, on3d) {
  const all22 = cam.mode === "all22";
  const narrow = aspect < 1;
  const pts = all22
    ? [...state.offense, ...state.defense]
        .map((p) => [p.x, p.y])
        .concat([
          [CENTER_X, state.los + 18],
          [2, state.los],
          [FIELD_WIDTH - 2, state.los],
        ])
    : sheetPoints(state, routes, isRunPlay);
  const headZ = 2.2 * figScale;
  const fov = all22 ? (narrow ? 34 : 28) : narrow ? 40 : 42;
  const baseElev = all22 ? (narrow ? 1.0 : 0.82) : narrow ? 0.62 : 0.42;
  const minD = all22 ? 28 : narrow ? 20 : 16;
  const maxD = 175;
  const wide = { ...safe, left: 0.03, right: 0.97 };
  const tall = { ...wide, top: Math.min(safe.top, safe.rawTop) };
  let best = null;
  for (const band of [safe, wide, tall]) {
    for (const k of [1, 1.3, 1.7, 2.2, 2.7]) {
      const g = fitBand(pts, {
        aspect,
        fov,
        elev: Math.min(1.18, baseElev * k),
        headZ,
        minD,
        maxD,
        safe: band,
        bounded: on3d,
      });
      if (g.ok) return g;
      if (!best) best = g;
    }
  }
  return best;
}

export function fitResultGoal(cam, state, aspect, safe, figScale, on3d) {
  const all22 = cam.mode === "all22";
  const narrow = aspect < 1;
  const pts = deadPoints(state);
  const headZ = 2.4 * figScale;
  const fov = all22 ? (narrow ? 34 : 28) : narrow ? 40 : 42;
  const baseElev = all22 ? (narrow ? 1.0 : 0.82) : narrow ? 0.64 : 0.46;
  const minD = all22 ? 26 : narrow ? 18 : 16;
  const maxD = 175;
  const wide = { ...safe, left: Math.min(safe.left, 0.03), right: Math.max(safe.right, 0.97) };
  const tall = { ...wide, top: Math.min(safe.top, safe.rawTop) };
  let best = null;
  let bestTop = -Infinity;
  for (const band of [safe, wide, tall]) {
    for (const [k, f] of [
      [1, fov],
      [1.25, fov],
      [1.55, fov],
      [1.9, fov],
      [2.3, fov],
      [2.6, Math.max(fov, 50)],
    ]) {
      const g = fitBand(pts, {
        aspect,
        fov: f,
        elev: Math.min(1.26, baseElev * k),
        headZ,
        minD,
        maxD,
        safe: band,
        bounded: on3d,
      });
      if (g.ok) return g;
      const ext = extentOf(g, aspect, pts, headZ);
      const topScore = ext ? ext.top - band.top : -99;
      if (!best || topScore > bestTop) {
        best = g;
        bestTop = topScore;
      }
    }
  }
  return best;
}

export function shouldSettleTackle(state, look) {
  return !!(look && look.name === "gameday" && !look.pending && state && whoFalls(state).size > 0);
}

export function liveSafeBand({ w, h, topPx }) {
  return {
    left: 30 / Math.max(1, w),
    right: 1 - 30 / Math.max(1, w),
    top: (topPx + 20) / Math.max(1, h),
    bottom: Math.min(0.86, 1 - 68 / Math.max(1, h)),
  };
}

export function fitLive3dGoal(cam, state, { aspect, w, h, safe, routes = null }) {
  const narrow = aspect < 1;
  const gamedayFigScale = narrow ? 1.75 : w < 900 ? 1.3 : 1.14;
  const shot = { aspect, narrow, huddle: false, replay: false, routes, safe, figScale: gamedayFigScale, holdBottom: false };
  if (cam && cam.mode === "all22") return gamedayCameraGoal("all22", state, shot);
  const base = gamedayCameraGoal("broadcast", state, shot);
  const extra = [];
  if (state.phase === "dead" && state.result) {
    const fallers = whoFalls(state);
    if (fallers.size) {
      const plan = tacklePlan(state, fallers);
      for (const id of fallers) {
        const p =
          (state.byId && state.byId[id]) ||
          state.offense.find((q) => q.id === id) ||
          state.defense.find((q) => q.id === id);
        if (!p) continue;
        const c = plan ? tackleCarry(plan, id, plan.carry.T, gamedayFigScale) : { dx: 0, dy: 0 };
        const wx = plan ? cos(plan.way) : 0;
        const wy = plan ? sin(plan.way) : -1;
        const sp = plan && plan.back ? 1.85 : 1.15;
        extra.push([p.x, p.y], [p.x + c.dx, p.y + c.dy], [p.x + c.dx + wx * sp, p.y + c.dy + wy * sp], [p.x, p.y - 2.6]);
        if (state.result.kind === "sack") {
          extra.push([p.x - 1.1, p.y - 1.6], [p.x + 1.1, p.y - 1.6]);
        }
      }
    }
  } else if (state.phase === "live" && state.qb && !state.qbRunner) {
    const check = [[state.qb.x, state.qb.y - 1.6]];
    for (const d of state.defense) {
      if (d.down > 0) continue;
      if (hypot(d.x - state.qb.x, d.y - state.qb.y) <= 4) check.push([d.x, d.y]);
    }
    const ext = extentOf(base, aspect, check, 2.2 * gamedayFigScale);
    if (!ext || ext.bottom > 0.9 || ext.a < 0.02 || ext.b > 0.98) {
      extra.push([state.qb.x, state.qb.y - 2.0], ...check.slice(1));
    }
  }
  if (!extra.length) return base;
  const pts = gamedayFramePoints(state, shot).concat(extra);
  const air = state.phase === "air" || (state.phase === "dead" && !state.carrier);
  const top = safe.top;
  const band = { ...safe, top: Math.max(safe.top, narrow ? 0.27 : 0.3) };
  if (band.bottom - band.top < 0.36) band.top = Math.max(top, band.bottom - 0.36);
  const elev = narrow ? 0.62 : air ? 0.34 : 0.31;
  const fov = narrow ? 40 : 42;
  const minD = narrow ? 22 : air ? 16 : 13;
  const wide = { ...band, left: 0.03, right: 0.97 };
  const tall = { ...wide, top: Math.min(band.top, top) };
  let best = null;
  for (const sBand of [band, wide, tall]) {
    for (const k of [1, 1.35, 1.8, 2.4]) {
      const cand = gamedayFitShot(pts, { aspect, fov, elev: Math.min(1.1, elev * k), headZ: 2.2 * gamedayFigScale, minD, safe: sBand });
      if (cand.ok) return cand;
      best = best || cand;
    }
  }
  return best || base;
}

export function resultSafeBand({ w, h, topPx, resH }) {
  // Reserve headroom above every player's head so post-whistle defender tags
  // (17 px tall, anchored 5 px above head + 0.2 yd) stay strictly below .topbar / .scorebug.
  const rawTop = Math.min(0.33, (topPx + 48) / Math.max(1, h));
  const bottom = Math.max(rawTop + 0.28, 1 - (resH + 22) / Math.max(1, h));
  return {
    left: Math.max(0.045, 40 / Math.max(1, w)),
    right: Math.min(0.955, 1 - 40 / Math.max(1, w)),
    top: rawTop,
    rawTop,
    bottom,
  };
}

const SHORT_ROLE = {
  LE: "DE",
  RE: "DE",
  LDT: "DT",
  RDT: "DT",
  LCB: "CB",
  RCB: "CB",
  NB: "NB",
  FS: "FS",
  SS: "SS",
  MIKE: "M",
  WILL: "W",
  SAM: "S",
  DIME: "DB",
};

const tagBoxOverlap = (a, b) =>
  Math.min(a.x2, b.x2) > Math.max(a.x1, b.x1) && Math.min(a.y2, b.y2) > Math.max(a.y1, b.y1);

// Place Classic 2D post-whistle defender tags using placeTagBox against both
// prior tags and visible HUD obstacles (scorebug, topbar, result card) so tags
// never overlap each other or clip the HUD without moving players after the whistle.
export function layout2dDefLabels(cam, state, { figScale = 1, W = 0, H = 0, obstacles = [], measure = null } = {}) {
  if (!state || !state.defense) return [];
  const pad = 6;
  const h = 16;
  const placed = obstacles.map((r) => ({
    x1: r.x1 - 4,
    x2: r.x2 + 4,
    y1: r.y1 - 4,
    y2: r.y2 + 4,
  }));
  const defs = [];
  for (const d of state.defense) {
    const z = (d.down > 0 ? 0.85 : 2.0) * (figScale || 1);
    const sp = project(cam, d.x, d.y, z);
    if (!sp || !Number.isFinite(sp.x) || !Number.isFinite(sp.y)) continue;
    if (W > 0 && (sp.x < -30 || sp.x > W + 30)) continue;
    if (H > 0 && (sp.y < -30 || sp.y > H + 30)) continue;
    defs.push({ d, sp });
  }
  defs.sort((a, b) => b.sp.y - a.sp.y || a.sp.x - b.sp.x);

  const out = [];
  for (const { d, sp } of defs) {
    const text = SHORT_ROLE[d.role] || d.role;
    const tw = measure ? measure(text) : text.length * 6.6;
    const w = Math.ceil(tw + 9);
    const prevCount = placed.length;
    let box = placeTagBox(sp.x, sp.y, w, h, { placed, W, H, pad });
    let blocked = false;
    for (let i = 0; i < prevCount; i++) {
      if (tagBoxOverlap(box, placed[i])) {
        blocked = true;
        break;
      }
    }
    if (blocked) {
      const minCx = W > 0 ? pad + w / 2 : -Infinity;
      const maxCx = W > 0 ? W - pad - w / 2 : Infinity;
      const minTop = H > 0 ? pad : -Infinity;
      const maxTop = H > 0 ? H - pad - h : Infinity;
      let best = null;
      let bestDist = Infinity;
      for (let ring = 1; ring <= 6; ring++) {
        const r = ring * 18;
        for (let step = 0; step < 16; step++) {
          const ang = (step * Math.PI * 2) / 16;
          const cx = clamp(sp.x + cos(ang) * r, minCx, maxCx);
          const top = clamp(sp.y - h - 5 + sin(ang) * r, minTop, maxTop);
          const cand = { x1: cx - w / 2, x2: cx + w / 2, y1: top, y2: top + h, cx, top, moved: true };
          let hits = false;
          for (let i = 0; i < prevCount; i++) {
            if (tagBoxOverlap(cand, placed[i])) {
              hits = true;
              break;
            }
          }
          if (!hits) {
            const dist = hypot(cx - sp.x, top + h - sp.y);
            if (dist < bestDist) {
              bestDist = dist;
              best = cand;
            }
          }
        }
        if (best) break;
      }
      if (best) {
        box = best;
        placed[prevCount] = { x1: box.x1 - 2, x2: box.x2 + 2, y1: box.y1 - 2, y2: box.y2 + 2 };
      }
    }
    out.push({ id: d.id, role: d.role, text, ax: sp.x, ay: sp.y, w, h, box });
  }
  return out;
}

function draw2dDefLabels(g, cam, state, { figScale, W, H, obstacles }) {
  g.clearRect(0, 0, W, H);
  g.save();
  g.font = '700 11px "Barlow Condensed", "Arial Narrow", system-ui, sans-serif';
  const tags = layout2dDefLabels(cam, state, {
    figScale,
    W,
    H,
    obstacles,
    measure: (t) => g.measureText(t).width,
  });
  for (const { text, ax, ay, w, h, box } of tags) {
    if (box.moved) {
      const sx = clamp(ax, box.x1, box.x2);
      const sy = clamp(ay, box.y1, box.y2);
      if (hypot(ax - sx, ay - sy) >= 3) {
        g.strokeStyle = "rgba(255,255,255,0.48)";
        g.lineWidth = 1;
        g.beginPath();
        g.moveTo(sx, sy);
        g.lineTo(ax, ay);
        g.stroke();
      }
    }
    g.fillStyle = "rgba(10,12,16,0.74)";
    g.fillRect(box.x1, box.top, w, h);
    g.fillStyle = "#ffffff";
    g.textAlign = "center";
    g.textBaseline = "middle";
    g.fillText(text, box.cx, box.top + h / 2 + 0.5);
  }
  g.restore();
}

export function createPicture({ stage, canvas, overlay, bug, sheet, scout, prefs, savePrefs }) {
  const ctx = canvas.getContext("2d", { alpha: false, desynchronized: true });
  const diagramCanvas = document.createElement("canvas");
  diagramCanvas.className = "hc-diagram";
  diagramCanvas.setAttribute("aria-hidden", "true");
  if (bug && bug.parentNode === stage) stage.insertBefore(diagramCanvas, bug);
  else stage.append(diagramCanvas);
  const dctx = diagramCanvas.getContext("2d");

  const cam = createCamera();
  const separator = createDrawnSeparator();
  let W = 1280;
  let H = 720;
  let snapNext = true;
  let lastLookName = "";
  let settledFrames = 0;
  let lastWasLive = false;
  let lastStateRef = null;

  // Live HUD elements only; the Play Sheet and Scout panel are framed explicitly
  // while calling a play so Gameday's live inset heuristic does not treat the
  // narrow right-hand scout panel as a full-width top bar.
  initLook({
    stage,
    prefs,
    savePrefs,
    overlay,
    hud: [".topbar", ".scorebug", ".radio", ".hc-result"],
  });

  function resize() {
    const r = stage.getBoundingClientRect();
    const w = Math.max(2, Math.round(r.width));
    const h = Math.max(2, Math.round(r.height));
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pw = Math.max(2, Math.round(w * dpr));
    const ph = Math.max(2, Math.round(h * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (diagramCanvas.width !== pw || diagramCanvas.height !== ph) {
      diagramCanvas.width = pw;
      diagramCanvas.height = ph;
    }
    dctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    W = r.width || w;
    H = r.height || h;
  }

  window.addEventListener("resize", resize);
  new ResizeObserver(() => {
    const r = stage.getBoundingClientRect();
    if (Math.round(r.width) !== Math.round(W) || Math.round(r.height) !== Math.round(H)) resize();
  }).observe(stage);

  function hudRects(live) {
    const base = stage.getBoundingClientRect();
    return [bug, live ? null : scout].filter(Boolean).map((el) => {
      const r = el.getBoundingClientRect();
      return { x0: r.left - base.left, x1: r.right - base.left, y1: r.bottom - base.top };
    });
  }

  function deadObstacles() {
    const base = stage.getBoundingClientRect();
    const resEl = stage.querySelector(".hc-result") || document.querySelector(".hc-result");
    const topEl = document.querySelector(".topbar");
    const out = [];
    for (const el of [topEl, bug, resEl, scout]) {
      if (!el || el.hidden || el.classList.contains("is-hidden")) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      out.push({
        x1: r.left - base.left,
        x2: r.right - base.left,
        y1: r.top - base.top,
        y2: r.bottom - base.top,
      });
    }
    return out;
  }

  function topInsetPx(sr) {
    let topPx = 16;
    for (const el of [document.querySelector(".topbar"), bug]) {
      if (!el || el.hidden) continue;
      const r = el.getBoundingClientRect();
      if (r.height > 2 && r.bottom > sr.top) topPx = Math.max(topPx, r.bottom - sr.top);
    }
    return topPx;
  }

  function sheetSafe() {
    const sr = stage.getBoundingClientRect();
    const w = sr.width || W;
    const h = sr.height || H;
    const rawTop = Math.min(0.28, (topInsetPx(sr) + 12) / h);
    // Use offsetHeight/offsetWidth rather than animated bounding rects so the
    // camera locks onto the Play Sheet's resting band on frame 1 with no drift.
    const sheetH = sheet && !sheet.classList.contains("is-hidden") ? sheet.offsetHeight || h * 0.43 : 0;
    const bottom = Math.max(rawTop + 0.26, 1 - (sheetH + 14) / h);
    const scoutW = w > 900 && scout && !scout.classList.contains("is-hidden") ? (scout.offsetWidth || 0) + 28 : 28;
    const top = bottom - rawTop < 0.38 ? rawTop : Math.max(rawTop, Math.min(0.22, bottom - 0.42));
    return {
      left: 28 / w,
      right: Math.max(0.55, 1 - scoutW / w),
      top,
      rawTop,
      bottom,
    };
  }

  function resultSafe() {
    const sr = stage.getBoundingClientRect();
    const w = sr.width || W;
    const h = sr.height || H;
    const resEl = stage.querySelector(".hc-result") || document.querySelector(".hc-result");
    const resH = resEl && !resEl.hidden ? resEl.offsetHeight || resEl.getBoundingClientRect().height || h * 0.28 : 0;
    return resultSafeBand({ w, h, topPx: topInsetPx(sr), resH });
  }

  function diagramBounds(live) {
    const safe = live ? { left: 16 / Math.max(1, W), right: 1 - 16 / Math.max(1, W), rawTop: 0.14, bottom: 0.94 } : sheetSafe();
    return {
      x0: Math.max(12, safe.left * W),
      x1: Math.min(W - 12, safe.right * W),
      y0: Math.max(12, safe.rawTop * H),
      y1: Math.min(H - 12, safe.bottom * H),
    };
  }

  function goalFor(state, call, routes, live, dead, figScale) {
    const aspect = W / Math.max(1, H);
    const ls = lookState();
    const on3d = ls.name === "gameday";
    if (dead) {
      return fitResultGoal(cam, state, aspect, resultSafe(), figScale, on3d);
    }
    if (live) {
      if (on3d) {
        const sr = stage.getBoundingClientRect();
        const w = sr.width || W;
        const h = sr.height || H;
        const safe = liveSafeBand({ w, h, topPx: topInsetPx(sr) });
        return fitLive3dGoal(cam, state, { aspect, w, h, safe, routes });
      }
      return cameraGoal(cam, state, aspect, false, { figScale });
    }
    const safe = sheetSafe();
    const isRunPlay = call ? isRun(playOf(call)) : false;
    // Frame the Play Sheet through shared cameraGoal's holdBottom band on 3D;
    // fall back to fitSheetGoal in Classic 2D or if a formation clips the band.
    if (on3d) {
      const candidate = cameraGoal(cam, state, aspect, false, { safe, routes, holdBottom: true, figScale });
      if (candidate) {
        const off = state.offense.map((p) => [p.x, p.y]);
        const ext = extentOf(candidate, aspect, off, 2.2 * figScale);
        if (ext && ext.top >= safe.rawTop - 0.015 && ext.bottom <= safe.bottom + 0.015 && ext.a >= safe.left - 0.03 && ext.b <= safe.right + 0.03) {
          return candidate;
        }
      }
    }
    return fitSheetGoal(cam, state, routes, isRunPlay, aspect, safe, figScale, on3d);
  }

  function draw({ state, call, theme, live, dead, dt, now, lead, paused = false }) {
    const sr = stage.getBoundingClientRect();
    if (Math.round(sr.width) !== Math.round(W) || Math.round(sr.height) !== Math.round(H)) resize();

    const ls = lookState();
    if (ls.name !== lastLookName) {
      lastLookName = ls.name;
      settledFrames = 0;
      snapNext = true;
    }

    dctx.clearRect(0, 0, W, H);
    if (!state || !theme) {
      diagramCanvas.hidden = true;
      lastWasLive = false;
      lastStateRef = null;
      separator.clear();
      if (ls.name !== "gameday") {
        ctx.fillStyle = "#0d1526";
        ctx.fillRect(0, 0, W, H);
      }
      return;
    }

    const returnedToSheet = lastWasLive && !live;
    if (returnedToSheet) snapNext = true;

    const play = live ? state.hc && state.hc.play : call ? playOf(call) : null;
    const showRoutes = state.phase === "presnap" && play && !isRun(play);
    const readMap = showRoutes ? displayReadMap(state, call) : new Map();

    // Temporarily populate any missing display read numbers (e.g. `4 RB` checkdown
    // unlocked in Draw Up) before computing routes and rendering, then restore.
    const savedReads = [];
    for (const p of state.offense) {
      if (readMap.has(p.id) && p.readNum !== readMap.get(p.id)) {
        savedReads.push([p, p.readNum]);
        p.readNum = readMap.get(p.id);
      }
    }

    // On 3D Gameday pre-snap (both Play Sheet and live line), hand off backfield
    // read chips behind the OL/QB to diagram.js so they sit beside the back with
    // a crisp stem instead of directly on top of OL/QB helmets.
    const backfieldChips = new Set();
    if (ls.name === "gameday" && showRoutes) {
      for (const p of state.offense) {
        if (readMap.has(p.id) && isBackfieldBehindLine(state, p)) backfieldChips.add(p.id);
      }
    }

    const routes = showRoutes ? routeList(state) : null;
    const figScale = cam.mode === "all22" ? 1 : 1.25;
    const goal = goalFor(state, call, routes, live, dead, figScale);
    const snapped = snapNext;
    easeCamera(cam, goal, paused ? 0 : dt, snapNext);
    snapNext = false;

    const on3d = ls.name === "gameday" && !ls.pending;
    const hud = hudRects(live);
    const view = {
      coach: true,
      aids: { readNums: false, ghost: 0 },
      routes,
      routeNames: null,
      hud,
      hoverId: null,
      keyDefender: null,
      huddle: false,
      vision: null,
      focusId: null,
      knownRoutes: null,
      defLabels: on3d && dead,
      reveal: dead,
      tele: null,
      quality: 0,
      theme,
      replay: false,
      figScale,
      lead: lead || 0,
    };

    const cut = state !== lastStateRef;
    lastStateRef = state;

    // Suppress only handed-off backfield chips from overlay.js during 3D render()
    // while keeping their routes colored through `view.routes`.
    const hiddenForOverlay = [];
    for (const p of state.offense) {
      if (backfieldChips.has(p.id)) {
        hiddenForOverlay.push([p, p.readNum]);
        p.readNum = null;
      }
    }

    const restorePos = live
      ? separator.apply(state, { figScale, dt: paused ? 0 : dt, cut: cut || snapped, lead: lead || 0, pose: dead ? goal : null, W, H, on3d, paused })
      : null;
    if (!live) separator.clear();

    const show2dDefLabels = !on3d && live && dead && state.phase === "dead" && !ls.pending;
    try {
      if (ls.name === "gameday" && returnedToSheet) {
        // Flush scene.js's dead-play carry spots so returning to the static Play
        // Sheet snaps all 11 offensive players straight onto their formation marks.
        const flushState = { ...state, offense: [], defense: [], phase: "presnap" };
        render(ctx, cam, flushState, { ...view, routes: null, defLabels: false, reveal: false }, W, H, now);
      }
      render(ctx, cam, state, view, W, H, now);
      if (show2dDefLabels) {
        draw2dDefLabels(dctx, cam, state, { figScale, W, H, obstacles: deadObstacles() });
      }
    } finally {
      if (restorePos) restorePos();
      for (const [p, prev] of hiddenForOverlay) p.readNum = prev;
      for (const [p, prev] of savedReads) p.readNum = prev;
    }

    lastWasLive = !!live;

    const lsAfter = lookState();
    const rendered = !lsAfter.pending && (lsAfter.name === "classic" || (lsAfter.drawn && Object.keys(lsAfter.drawn).length > 0));
    if (rendered) settledFrames += 1;

    const showSheetDiagram = !live && !!call && rendered && state.phase === "presnap";
    const showLiveBackfieldChips = live && rendered && state.phase === "presnap" && backfieldChips.size > 0;
    diagramCanvas.hidden = !(showSheetDiagram || showLiveBackfieldChips || show2dDefLabels);
    if (showSheetDiagram || showLiveBackfieldChips) {
      // Only draw HC1's own overlay once the active renderer has synced its camera projection matrix.
      const anchor = project(cam, state.ballX, state.los, 0);
      if (anchor && Number.isFinite(anchor.x) && Number.isFinite(anchor.y)) {
        const bounds = diagramBounds(live);
        if (showSheetDiagram) {
          drawDiagram(dctx, cam, state, call, { figScale, bounds, backfieldChips, readMap, small: W < 600 });
        } else {
          drawBackfieldChips(dctx, cam, state, readMap, backfieldChips, { figScale, bounds, small: W < 600 });
        }
      }
    }
  }

  function settled() {
    const ls = lookState();
    if (ls.pending) return false;
    if (ls.name === "gameday" && (!ls.drawn || Object.keys(ls.drawn).length === 0)) return false;
    return settledFrames >= 3;
  }

  function snap() {
    snapNext = true;
  }

  resize();

  return {
    cam,
    get W() {
      return W;
    },
    get H() {
      return H;
    },
    resize,
    draw,
    snap,
    settled,
    prepareTheme,
    cheer,
    lookSetting,
    CREDITS,
    lookState,
  };
}
