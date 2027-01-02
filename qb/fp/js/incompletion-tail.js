import { FIELD_WIDTH, END_LINE_OWN, END_LINE_OPP } from "../../js/sim/field.js";
import { DT } from "../../js/sim/engine.js";
import { deadBall } from "../../js/gameday/motion.js";
import { tailTouch } from "../../js/gameday/solid-loose.js";
import { createTailBodies, stepTailBodies, tailKeeps } from "../../js/gameday/tail-bodies.js";

// Single tunable constant for how long live play and All-22 / Teach Tape
// replay keep rolling after an incomplete pass before the result comes up.
export const INCOMPLETION_TAIL_SEC = 1.15;

// Ball center height when resting on the turf (matches REST in motion.js).
export const BALL_TURF_Z = 0.12;

const CARRY_SEC = 0.22;
const DECEL_CARRY = 3.0; // yd/s^2 during the initial follow-through beat
const DECEL_EASE = 7.2; // yd/s^2 as skill players ease out of their stride
const DECEL_LINE = 7.8; // yd/s^2 for OL/DL pulling up
const DECEL_QB = 9.5; // yd/s^2 so a rolling QB settles smoothly without camera jerk
const WALL_BRAKE = 14.0; // extra smooth deceleration near stadium walls
const MIN_SEP = 0.78; // yd soft body separation distance
const MAX_SEP_DV = 1.8; // yd/s bounded separation nudge (prevents overlap without jumps)
const MAX_TAIL_SPEED = 11.0; // yd/s hard cap on tail velocity
const TURN_RUN = 5.0; // rad/s facing rate while still moving
const TURN_LOOK = 3.5; // rad/s facing rate turning toward the dead ball once slowed
const X_MIN = -5;
const X_MAX = FIELD_WIDTH + 5;
const Y_MIN = END_LINE_OWN - 4;
const Y_MAX = END_LINE_OPP + 4;

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

function angleDiff(a, b) {
  let d = (a - b) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function turnToward(current, target, maxStep) {
  const diff = angleDiff(target, current);
  if (Math.abs(diff) <= maxStep) return target;
  return current + Math.sign(diff) * maxStep;
}

const sampleWrap = { ball: null, result: { why: "" }, t: 0 };

// Pure deterministic ball state along the incompletion tail, evaluated from
// the immutable origin snapshot so live play, replay, and scrubbing match.
export function sampleTailBall(tail, since = 0) {
  const elapsed = Math.max(0, since);
  sampleWrap.ball = tail;
  sampleWrap.result.why = tail.why || "";
  sampleWrap.t = tail.missT;
  const down = deadBall(sampleWrap, elapsed);
  return {
    x: down.x,
    y: down.y,
    z: Math.max(BALL_TURF_Z, down.z),
    dir: down.dir,
    tumble: down.tumble,
    loose: down.loose,
  };
}

// First-Person-only post-incompletion film: advances the ball through its
// fall, bounces, and skid while all 22 players carry momentum and ease up
// smoothly. Records at the sim's fixed 60 Hz DT so live play and All-22 /
// Teach Tape replay show identical deterministic motion. Nothing here alters
// the settled play result, grade, clock, or stats (`withOrigin` restores the
// exact incompletion-instant snapshot for grading and recording).
export function createIncompleteTail(state, meta = {}) {
  if (!state || !state.result || state.result.kind !== "incomplete") return null;

  const steps = Math.max(1, Math.round(INCOMPLETION_TAIL_SEC / DT));
  const duration = steps * DT;
  const missT = state.t;
  const missTapeT = Number.isFinite(meta.missTapeT) ? meta.missTapeT : missT;
  const b = state.ball;
  const originBall = {
    x: b.x,
    y: b.y,
    z: Math.max(BALL_TURF_Z, b.z ?? BALL_TURF_Z),
    state: b.state,
  };
  const all = [...state.offense, ...state.defense];
  const originPlayers = all.map((p) => ({
    p,
    x: p.x,
    y: p.y,
    vx: p.vx || 0,
    vy: p.vy || 0,
    facing: p.facing || 0,
    down: p.down || 0,
  }));

  const tail = {
    x: originBall.x,
    y: originBall.y,
    z: originBall.z,
    T: b.T || 0,
    from: b.from ? { x: b.from.x, y: b.from.y } : null,
    target: b.target ? { x: b.target.x, y: b.target.y } : null,
    vz0: b.vz0 || 0,
    releaseT: b.releaseT ?? missT,
    missT,
    missTapeT,
    why: state.result.why || "",
    duration,
    steps,
    elapsed: 0,
    active: true,
  };
  // Knocked loose, it leaves as the touch sent it.
  const touch = tailTouch(state);
  if (touch) tail.touch = touch;
  state.incompleteTail = tail;

  let stepIndex = 0;
  const bodies = createTailBodies(state, all);

  const film = {
    kind: "incomplete",
    tail,
    done: false,
    step(dt = DT) {
      if (film.done) return true;
      stepIndex += 1;
      const elapsed = Math.min(duration, stepIndex * DT);
      tail.elapsed = elapsed;
      state.t = missT + elapsed;

      const ballNow = sampleTailBall(tail, elapsed);
      state.ball.x = ballNow.x;
      state.ball.y = ballNow.y;
      state.ball.z = ballNow.z;
      state.ball.state = "dead";

      const qb = state.qb;
      const n = all.length;

      for (let i = 0; i < n; i++) {
        const p = all[i];
        if (p.down > 0) {
          p.vx = 0;
          p.vy = 0;
          continue;
        }
        let vx = p.vx || 0;
        let vy = p.vy || 0;
        const sp = Math.hypot(vx, vy);
        if (sp > 1e-4) {
          let decel;
          if (p === qb) decel = DECEL_QB;
          else if (p.pos === "OL" || p.pos === "DL") decel = elapsed < 0.12 ? 3.5 : DECEL_LINE;
          else decel = elapsed < CARRY_SEC ? DECEL_CARRY : DECEL_EASE;

          // Smooth extra braking if moving outward near the stadium wall.
          const nearOutX = (p.x < -2.5 && vx < 0) || (p.x > FIELD_WIDTH + 2.5 && vx > 0);
          const nearOutY = (p.y < END_LINE_OWN - 1.5 && vy < 0) || (p.y > END_LINE_OPP + 1.5 && vy > 0);
          if (nearOutX || nearOutY) decel += WALL_BRAKE;

          // A free rusher sprinting toward the QB pulls up and veers around
          // smoothly instead of running through the helmet camera.
          if (p.side === "D" && qb && sp >= 1.5) {
            const dx = qb.x - p.x;
            const dy = qb.y - p.y;
            const dist = Math.hypot(dx, dy);
            if (dist > 0.1 && dist < 3.0) {
              const toward = (vx * dx + vy * dy) / dist;
              if (toward > 0.5) {
                decel += 3.5;
                const sideSign = p.x >= qb.x ? 1 : -1;
                const tx = (-dy / dist) * sideSign;
                const ty = (dx / dist) * sideSign;
                vx += tx * 2.2 * dt;
                vy += ty * 2.2 * dt;
              }
            }
          }

          const newSp = Math.hypot(vx, vy);
          if (newSp > 1e-4) {
            const targetSp = Math.min(MAX_TAIL_SPEED, Math.max(0, newSp - decel * dt));
            const k = targetSp / newSp;
            vx *= k;
            vy *= k;
          }
          p.vx = vx;
          p.vy = vy;
        } else {
          p.vx = 0;
          p.vy = 0;
        }
      }

      // Gentle velocity-level separation so standing players don't walk
      // through each other while easing up (never moves the QB camera).
      if (bodies) stepTailBodies(bodies, dt, elapsed);
      for (let i = 0; i < n; i++) {
        const a = all[i];
        if (a.down > 0) continue;
        for (let j = i + 1; j < n; j++) {
          const c = all[j];
          if (c.down > 0 || (bodies && tailKeeps(a, c))) continue;
          const dx = c.x - a.x;
          const dy = c.y - a.y;
          const dist = Math.hypot(dx, dy);
          if (dist >= MIN_SEP || dist < 1e-4) continue;
          const rvx = (c.vx || 0) - (a.vx || 0);
          const rvy = (c.vy || 0) - (a.vy || 0);
          const moving = Math.hypot(a.vx || 0, a.vy || 0) + Math.hypot(c.vx || 0, c.vy || 0) > 0.25;
          const closing = (rvx * dx + rvy * dy) / dist < 0;
          if (!moving && !closing) continue;
          const push = Math.min(MAX_SEP_DV, ((MIN_SEP - dist) / MIN_SEP) * MAX_SEP_DV * 4 * dt);
          const nx = dx / dist;
          const ny = dy / dist;
          if (a !== qb) {
            a.vx = (a.vx || 0) - nx * push;
            a.vy = (a.vy || 0) - ny * push;
          }
          if (c !== qb) {
            c.vx = (c.vx || 0) + nx * push;
            c.vy = (c.vy || 0) + ny * push;
          }
        }
      }

      for (let i = 0; i < n; i++) {
        const p = all[i];
        if (p.down > 0) continue;
        const sp = Math.hypot(p.vx || 0, p.vy || 0);
        if (sp > MAX_TAIL_SPEED) {
          const k = MAX_TAIL_SPEED / sp;
          p.vx *= k;
          p.vy *= k;
        }
        p.x = clamp(p.x + (p.vx || 0) * dt, X_MIN, X_MAX);
        p.y = clamp(p.y + (p.vy || 0) * dt, Y_MIN, Y_MAX);

        const curSp = Math.hypot(p.vx || 0, p.vy || 0);
        if (curSp > 1.8 && p !== qb) {
          p.facing = turnToward(p.facing || 0, Math.atan2(p.vy, p.vx), TURN_RUN * dt);
        } else {
          const bx = ballNow.x - p.x;
          const by = ballNow.y - p.y;
          if (Math.hypot(bx, by) > 0.6) {
            p.facing = turnToward(p.facing || 0, Math.atan2(by, bx), TURN_LOOK * dt);
          }
        }
      }

      if (stepIndex >= steps) {
        film.done = true;
        tail.active = false;
        return true;
      }
      return false;
    },
    finish() {
      film.done = true;
      tail.active = false;
    },
    withOrigin(fn) {
      const savedT = state.t;
      const savedBall = { x: state.ball.x, y: state.ball.y, z: state.ball.z, state: state.ball.state };
      const savedPlayers = originPlayers.map((o) => ({
        p: o.p,
        x: o.p.x,
        y: o.p.y,
        vx: o.p.vx,
        vy: o.p.vy,
        facing: o.p.facing,
        down: o.p.down,
      }));
      state.t = missT;
      state.ball.x = originBall.x;
      state.ball.y = originBall.y;
      state.ball.z = originBall.z;
      state.ball.state = originBall.state;
      for (let i = 0; i < originPlayers.length; i++) {
        const o = originPlayers[i];
        o.p.x = o.x;
        o.p.y = o.y;
        o.p.vx = o.vx;
        o.p.vy = o.vy;
        o.p.facing = o.facing;
        o.p.down = o.down;
      }
      try {
        return fn();
      } finally {
        state.t = savedT;
        state.ball.x = savedBall.x;
        state.ball.y = savedBall.y;
        state.ball.z = savedBall.z;
        state.ball.state = savedBall.state;
        for (let i = 0; i < savedPlayers.length; i++) {
          const sp = savedPlayers[i];
          sp.p.x = sp.x;
          sp.p.y = sp.y;
          sp.p.vx = sp.vx;
          sp.p.vy = sp.vy;
          sp.p.facing = sp.facing;
          sp.p.down = sp.down;
        }
      }
    },
  };

  return film;
}
