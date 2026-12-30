// setup.freeScramble (off by default, and only with setup.scramble): the
// player's own steering (`move` with `manual`) runs the quarterback at a
// scrambler's pace from the moment he has the ball. Nothing here acts until
// he is first steered, so a snap nobody steers plays as it always has.
//
// state.free, kept from his first steered step to the end of the snap:
//   since    when he was first steered
//   held     seconds the input has been held without a break
//   effort   0..1, how far he has built from a pocket step to a run
//   gait     "set", "step" (a pocket step) or "run"
//   runAt    when he first ran at a scrambler's pace, or null
//   top      the speed (yd/s) he is working toward
//   left     { t, pressure, ttc, rusherId }: the rush when he committed to
//            leaving the pocket, or null
//   go       the same for the moment his present run began, or null
//   threat   when he began attacking the line, or null
//   carry    { vx, vy, speed }: the pace his feet still carry, which fades
//            after he lets go, for the cost of a throw on the run
import { clamp } from "./geom.js";
import { hypot } from "./math.js";
import { OL_SPACING } from "./field.js";

export const FREE = {
  gun: 0.3, // seconds after the snap before he can go, from the gun
  center: 0.35, // and from under center
  pace: 0.92, // share of his top speed behind the line, ball up
  run: 1, // and as a runner
  step: 0.42, // share at the lightest push: a pocket step
  push: 2.5, // yd/s of his first step
  accel: 11, // yd/s per second
  brake: 16,
  cut: 15,
  build: 0.45, // seconds of held input to full effort
  runFrom: 4.5, // yd/s from which he is running
  box: 2 * OL_SPACING + 0.9 + 1.2, // yards either side of the ball where the pocket ends
  deep: 4, // yards behind his drop where he has left it
  fade: 14, // yd/s per second the carried pace fades
};

export const freeOn = (state) => !!(state && state.setup && state.setup.freeScramble && state.setup.scramble);

// When his feet are his on this drop.
export function freeFrom(state) {
  const d = state.drop || {};
  const base = state.formDef && state.formDef.qb === "center" ? FREE.center : FREE.gun;
  return Math.max(base, d.fake || 0, d.rpo ? d.mesh || 0 : 0);
}

// Whether steering moves him now.
export function freeReady(state) {
  if (!freeOn(state) || state.phase !== "live" || !state.ball || state.ball.state !== "held") return false;
  if (state.qbRunner) return true;
  const d = state.drop || {};
  if (d.run) return false;
  if (d.option) return !!state.optionKeep;
  if (d.rpo && !state.qbPulled && state.t < d.mesh) return false;
  return !state.blind && state.t >= freeFrom(state);
}

export function startFree(state) {
  if (!state.free) state.free = { since: state.t, held: 0, effort: 0, gait: "set", runAt: null, top: 0, left: null, threat: null, carry: { vx: 0, vy: 0, speed: 0 }, go: null };
  return state.free;
}

function toward(qb, wx, wy, limit, dt) {
  let dx = wx - qb.vx;
  let dy = wy - qb.vy;
  const dv = hypot(dx, dy);
  const max = limit * dt;
  if (dv > max) {
    dx *= max / dv;
    dy *= max / dv;
  }
  qb.vx += dx;
  qb.vy += dy;
}

// One steered step. `mv.pace` (0..1, 1 when left out) is how hard he is pushed.
export function freeMove(state, mv, dt) {
  const f = startFree(state);
  const qb = state.qb;
  const l = hypot(mv.x, mv.y) || 1;
  const ux = mv.x / l;
  const uy = mv.y / l;
  const runner = !!(state.tucked || state.qbRunner);
  const pace = clamp(Number.isFinite(mv.pace) ? mv.pace : 1, 0, 1);
  const share = runner ? FREE.run : FREE.step + (FREE.pace - FREE.step) * pace;
  f.held += dt;
  f.effort = clamp(f.held / FREE.build, 0, 1) * pace;
  f.top = qb.attrs.speed * share * (qb.fatigue ?? 1);
  const sp = hypot(qb.vx, qb.vy);
  if (sp < 1) {
    qb.vx = ux * FREE.push;
    qb.vy = uy * FREE.push;
  }
  const along = sp > 0.5 ? (qb.vx * ux + qb.vy * uy) / sp : 1;
  toward(qb, ux * f.top, uy * f.top, along > 0.85 && f.top > sp ? FREE.accel : FREE.cut, dt);
}

export function freeBrake(state, dt) {
  const f = state.free;
  if (hypot(state.qb.vx, state.qb.vy) < 1.5) f.go = null;
  f.held = 0;
  f.effort = 0;
  f.top = 0;
  toward(state.qb, 0, 0, FREE.brake, dt);
}

// After each step of his. Returns the side he leaves by when this step takes
// the play off schedule, else 0.
export function freeTrack(state, mv, dt) {
  const f = state.free;
  const qb = state.qb;
  const sp = hypot(qb.vx, qb.vy);
  f.gait = sp >= FREE.runFrom ? "run" : sp > 0.6 ? "step" : "set";
  if (f.gait === "run" && f.runAt === null) f.runAt = state.t;
  const rush = () => ({ t: state.t, pressure: state.pressure.level, ttc: state.pressure.ttc, rusherId: state.pressure.rusherId || null });
  if (!f.go && sp > 2.5) f.go = rush();
  const c = f.carry;
  if (sp >= c.speed) Object.assign(c, { vx: qb.vx, vy: qb.vy, speed: sp });
  else {
    const next = Math.max(sp, c.speed - FREE.fade * dt);
    const k = c.speed > 0 ? next / c.speed : 0;
    Object.assign(c, { vx: c.vx * k, vy: c.vy * k, speed: next });
  }
  const off = qb.x - state.ballX;
  const set = state.setPoint || state.dropTarget;
  const out = Math.abs(off) > FREE.box || (set && set.y - qb.y > FREE.deep);
  if (state.scramble || !out) return 0;
  if (state.drop.boot && mv.y <= 0) return 0;
  const now = rush();
  const go = f.go || now;
  f.left = { t: go.t, pressure: go.pressure !== "clean" ? go.pressure : now.pressure, ttc: Math.min(go.ttc, now.ttc), rusherId: go.rusherId || now.rusherId };
  return Math.sign(mv.x || off) || 1;
}
