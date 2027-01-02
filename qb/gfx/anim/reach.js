// A defender going for a pass. With the inside position he goes up and
// takes it in both hands as a receiver would; trailing or beside the
// receiver he chops his near hand through the catch point; standing in
// the lane he gets his hands up as the ball comes by. The motion itself
// is the catcher's (layers/catch/catcher.js), driven by the catch layer.
import { wrap } from "./locomotion/math.js";
import { flightAt, flightVel, closesIn, breaks, laneAt } from "./layers/catch/flight.js";
import { DT } from "../../js/sim/engine.js";
import { deflects, ownsLane } from "./layers/deflect/read.js";
import { createCatcher, resetCatcher, start, startLane, aimLane, stepCatcher, resume } from "./layers/catch/catcher.js";
import { defendDuel } from "./layers/catch/contest-move.js";

const OPEN = 0.8; // seconds before the ball arrives that he may commit
const NEAR = 1.5; // yards he expects to be from where it comes down
// Where his run is foreseen outright, as far as the simulation counts him
// in the contest, with a little for what the forecast misses.
const nearOf = (s, p, f) => (breaks(s, p) ? 1.7 + (f.wide || 0) : NEAR);
const LANE = 1.0; // yards off the flight line he reaches for a pass going by

// on: he is going for the catch point with both hands (the drawn ball may
// bend in between them); w, up: how far his hands are up; took: seconds
// since he took it, or -1; turned: radians his whole body stands turned
// from the game's facing.
export function createReach() {
  return { on: false, w: 0, up: 0, took: -1, turned: 0, C: null, size: 0.3, tried: NaN, as: { x: 0, y: 0, face: 0, k: 1 } };
}
function rest(R) { R.on = false; R.w = R.up = R.turned = 0; R.took = -1; }

export function stepReach(R, m, f, size, dt, cut) {
  R.size = size;
  if (cut) { rest(R); R.tried = R.dueled = NaN; if (R.C) resetCatcher(R.C); }
}

// The frame the source figure is built in, so that it turns with him.
export function sourceFrame(m) {
  const R = m.reach;
  if (!R || !R.turned || m.intent.eyes) return m.frame;
  Object.assign(R.as, m.frame);
  R.as.face = wrap(m.frame.face - R.turned);
  return R.as;
}

// The catch layer lays the pose in its own hook.
export function applyReach() {}

// The catch layer brings a picked ball down in its hold hook.
export function bringDown() { return null; }

const at = [0, 0, 0], vel = [0, 0, 0];

// Steps one defender before he is animated. Returns his catcher or null.
export function defend(R, m, F, f, dt, cut) {
  if (ownsLane(F.play, m.id)) { if (R.C && R.C.mode) resetCatcher(R.C); rest(R); return null; }
  let C = R.C;
  const I = m.intent, p = m.it.p;
  const duel = f.duel && f.duel.live ? defendDuel(R, m, F, f, dt, cut) : undefined;
  if (duel) C = duel;
  else if (C && C.mode) {
    if (C.key !== f.key || C.of !== f.of || !f.on) resetCatcher(C);
    else {
      // Called off when he can no longer get there.
      if (C.mode === "go" && !C.lane && f.air && C.left > 0.3 && closesIn(f, F.play, m.it) > nearOf(F.play, p, f) + 0.8) C.mode = "out";
      // In the lane he keeps adjusting as he moves.
      if (C.mode === "go" && C.lane && f.air && C.meetT - f.now > 0.03) {
        const t = laneAt(f, p.x, p.y, p.vx || 0, p.vy || 0, reachOf(p), 0.7);
        if (t > 0) { const u = Math.max(0, t - dt); flightAt(f, u, at); flightVel(f, u, vel); aimLane(C, at, vel, t, cut ? 1 : Math.min(1, dt * 20)); }
      }
      stepCatcher(C, m, F, f, dt, cut);
    }
  } else if (f.on && !f.flip && !I.eyes) {
    if (f.air) {
      if (!I.why && !(p.rush && p.rush.phase !== "dropped") && R.tried !== f.key) {
        const dx = f.meet[0] - I.x, dy = f.meet[1] - I.y;
        if (f.left < OPEN && !(f.duel && f.duel.live) && Math.abs(dx) < 9 && Math.abs(dy) < 9 && f.now > Math.min(0.2, f.T * 0.3)) {
          const far = closesIn(f, F.play, m.it);
          // Too late to start this close to the end of the flight.
          if (far < nearOf(F.play, p, f) && (f.left > 0.16 || cut)) {
            C = R.C ||= createCatcher(m, true);
            R.tried = f.key;
            start(C, m, f);
            stepCatcher(C, m, F, f, dt, cut);
          }
        }
        if (!(C && C.mode) && f.left > 0.2 && f.now > 0.04 && !deflects(F.play)) {
          const t = laneTime(f, I, p);
          if (t > 0) {
            C = R.C ||= createCatcher(m, true);
            R.tried = f.key;
            const u = Math.max(0, t - (dt || DT));
            flightAt(f, u, at); flightVel(f, u, vel);
            startLane(C, m, f, at, vel, t);
            stepCatcher(C, m, F, f, dt, cut);
          }
        }
      }
    } else if (f.taker === m.id && f.since < 0.5 && (cut || f.was)) {
      C = R.C ||= createCatcher(m, true);
      C.size = R.size;
      resume(C, m, F, f);
    }
  }
  if (!C || !C.mode) { rest(R); return null; }
  R.w = C.w; R.up = C.hands * C.live; R.turned = C.turned;
  R.on = !duel && C.mode === "go" && !C.lane && (R.up > 0.5 || (C.aims > 0.5 && C.left < 0.3)) && C.two > 0.5;
  R.took = C.mode === "held" ? C.t : -1;
  return C;
}

const reachOf = (p) => ((p.attrs && p.attrs.reach) || 2.4) + 0.25;

// When the ball will pass within reach of him on its way, or 0.
function laneTime(f, I, p) {
  const x = p.x - f.fx, y = p.y - f.fy;
  const along = x * f.ux + y * f.uy, off = Math.abs(-x * f.uy + y * f.ux);
  if (off > LANE + 3 || along < 2.5 || along > f.len - 1.5) return 0;
  // Only a man looking at the passer plays it.
  if (Math.abs(wrap(Math.atan2(f.fy - I.y, f.fx - I.x) - I.face)) > 1.3) return 0;
  const t = laneAt(f, p.x, p.y, p.vx || 0, p.vy || 0, reachOf(p), 0.45);
  return t - f.now > 0.1 ? t : 0;
}
