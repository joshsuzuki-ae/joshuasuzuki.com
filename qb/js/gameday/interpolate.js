import { GRAVITY } from "../sim/field.js";
import { ballHeightAt } from "../sim/ball.js";

// Sim to render: where the players and the ball are on a display frame that
// falls between two fixed simulation steps. No DOM and no three.js, and the
// simulation's state is only read.
//
//   const interp = createInterpolator();
//   interp.sample(state, flow.lead);          live, once a display frame
//   interp.sampleTape(state, app.frames, flow.tape);   or on a replay
//   const p = interp.get("o_X");             { x, y, vx, vy, facing }
//
// Field yards, as the simulation has them: x across, y downfield, z up.

export const STEP = 1 / 60;
// snap-flow.js records seven numbers a player, then x, y, z, in the air, phase.
const SLOTS = 7;
const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
const num = (v) => (Number.isFinite(v) ? v : 0);

// The short way round from angle a to angle b (radians, -PI..PI).
export function angleBetween(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
export const lerpAngle = (a, b, k) => a + angleBetween(a, b) * k;

// A critically damped spring, solved exactly so any frame length gives the
// same path. `s` holds { x, v } and is moved toward `goal`. `w` is its rate
// (1/s): it covers most of the way in about 4/w seconds.
export function spring(s, goal, w, dt) {
  if (!(dt > 0)) return s.x;
  const d = s.x - goal;
  const c = s.v + w * d;
  const e = Math.exp(-w * dt);
  s.x = goal + (d + c * dt) * e;
  s.v = (s.v - w * c * dt) * e;
  return s.x;
}
// The same for an angle.
export function springAngle(s, goal, w, dt) {
  const to = s.x + angleBetween(s.x, goal);
  return spring(s, to, w, dt);
}

// A camera's follow for one number: two springs in a row, so that speed and
// acceleration both start from nothing. Behind a goal moving steadily it
// lags 4/w seconds, as an exponential ease of rate w/4 does. `top` caps its
// speed (units/s).
export function createFollow(x = 0) {
  return { mid: { x, v: 0 }, out: { x, v: 0 } };
}
export function followTo(f, goal, w, dt, top = Infinity) {
  if (!(dt > 0)) return f.out.x;
  const n = top < Infinity ? Math.ceil(dt * 120 - 1e-6) : 1;
  const h = dt / n;
  for (let i = 0; i < n; i++) {
    // (Past `reach` the pull is that of a goal `reach` away, which cruises at `top`.)
    let g = goal;
    if (top < Infinity) {
      const reach = (top * 2) / w + (top * h) / 2;
      g = f.mid.x + clamp(goal - f.mid.x, -reach, reach);
    }
    spring(f.out, spring(f.mid, g, w, h), w, h);
  }
  return f.out.x;
}
export function followSet(f, x, v = 0) {
  f.mid.x = f.out.x = x;
  f.mid.v = f.out.v = v;
  return x;
}
export function followAngle(f, goal, w, dt, top) {
  return followTo(f, f.out.x + angleBetween(f.out.x, goal), w, dt, top);
}

// Cubic Hermite between a and b over a span of h seconds with end speeds va, vb.
export function hermite(a, va, b, vb, h, k) {
  const k2 = k * k;
  const k3 = k2 * k;
  return (2 * k3 - 3 * k2 + 1) * a + (k3 - 2 * k2 + k) * h * va + (3 * k2 - 2 * k3) * b + (k3 - k2) * h * vb;
}

// What live softening lets through untouched and how it absorbs the rest.
//   slip    position error in one step (yards) passed straight on
//   jolt    velocity change in one step (yards/s) passed straight on
//   most    the furthest a player is drawn from the simulation (yards)
//   settle  spring rate that brings him back (1/s)
//           (for jumps in position, `hop` instead of `most`)
//   cut     a jump longer than this (yards) is a teleport, drawn at once
export const SOFTEN = Object.freeze({ slip: 0.012, jolt: 0.8, most: 0.3, hop: 1, settle: 16, cut: 1.5 });

// Where the ball is on its arc `t` seconds of the play, or false when it is
// not on a known arc.
export function arcAt(ball, t, out) {
  if (!ball || !ball.T || !ball.from || !ball.target || !Number.isFinite(ball.releaseT)) return false;
  const el = clamp(t - ball.releaseT, 0, ball.T);
  const k = el / ball.T;
  out.x = ball.from.x + (ball.target.x - ball.from.x) * k;
  out.y = ball.from.y + (ball.target.y - ball.from.y) * k;
  const known = Number.isFinite(ball.vz0);
  out.z = known ? Math.max(0.12, ballHeightAt(ball, el)) : num(ball.z);
  out.vx = (ball.target.x - ball.from.x) / ball.T;
  out.vy = (ball.target.y - ball.from.y) / ball.T;
  out.vz = known ? ball.vz0 - GRAVITY * el : 0;
  return true;
}

// options:
//   mode     "ahead" (default) draws the latest step carried on by `lead`,
//            with no delay. "between" draws one step behind, blending the
//            last two steps.
//   step     the simulation's step, seconds
//   soften   live smoothing, false for none or overrides of SOFTEN
//   skipHop  (state, id) => true leaves a player's jump on this step alone,
//            for a renderer that eases that jump itself
//   exact    (player) => true draws him by plain extrapolation
export function createInterpolator({ mode = "ahead", step = STEP, soften = {}, skipHop = null, exact = null } = {}) {
  const soft = soften ? { ...SOFTEN, ...(soften === true ? {} : soften) } : null;
  const cutAt = soft ? soft.cut : SOFTEN.cut;
  const byId = new Map();
  const tracks = [];
  const ball = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, air: false };
  const frame = { t: 0, dt: 0, cut: true, players: tracks, ball };
  let of = null;
  let stream = "";
  let lastT = 0;
  let lastPhase = "";
  const ballWas = { x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, air: false };
  function stepBall(x, y, z, air, span) {
    const w = ballWas;
    w.px = span ? w.x : x;
    w.py = span ? w.y : y;
    w.pz = span ? w.z : z;
    w.vx = span ? (x - w.x) / span : 0;
    w.vy = span ? (y - w.y) / span : 0;
    w.vz = span ? (z - w.z) / span : 0;
    w.x = x;
    w.y = y;
    w.z = z;
    w.air = air;
  }
  const sx = { x: 0, v: 0 };

  function bind(state, kind) {
    tracks.length = 0;
    byId.clear();
    of = state.offense;
    stream = kind;
    for (const p of [...(state.offense || []), ...(state.defense || [])]) {
      const tr = { id: p.id, player: p, index: tracks.length, x: p.x, y: p.y, vx: num(p.vx), vy: num(p.vy), facing: num(p.facing), x0: p.x, y0: p.y, f0: num(p.facing), vx0: 0, vy0: 0, x1: p.x, y1: p.y, f1: num(p.facing), vx1: num(p.vx), vy1: num(p.vy), span: step, ox: 0, oy: 0, ovx: 0, ovy: 0, settle: 0, plain: false, soft: false };
      tr.vx0 = tr.vx1;
      tr.vy0 = tr.vy1;
      tracks.push(tr);
      byId.set(p.id, tr);
    }
  }

  function reset(tr, x, y, vx, vy, f) {
    tr.x0 = tr.x1 = x;
    tr.y0 = tr.y1 = y;
    tr.f0 = tr.f1 = f;
    tr.vx0 = tr.vx1 = vx;
    tr.vy0 = tr.vy1 = vy;
    tr.ox = tr.oy = tr.ovx = tr.ovy = 0;
    tr.soft = false;
  }

  function relax(tr, dt) {
    if (!tr.soft || dt <= 0) return;
    sx.x = tr.ox;
    sx.v = tr.ovx;
    spring(sx, 0, tr.settle, dt);
    tr.ox = sx.x;
    tr.ovx = sx.v;
    sx.x = tr.oy;
    sx.v = tr.ovy;
    spring(sx, 0, tr.settle, dt);
    tr.oy = sx.x;
    tr.ovy = sx.v;
    if (Math.abs(tr.ox) + Math.abs(tr.oy) < 1e-4 && Math.abs(tr.ovx) + Math.abs(tr.ovy) < 1e-2) {
      tr.ox = tr.oy = tr.ovx = tr.ovy = 0;
      tr.soft = false;
    }
  }

  // A new simulation step for one live player.
  function advance(state, tr, span) {
    const p = tr.player;
    const x = p.x;
    const y = p.y;
    const vx = num(p.vx);
    const vy = num(p.vy);
    const f = Number.isFinite(p.facing) ? p.facing : tr.f1;
    const ex = tr.x1 + tr.vx1 * span - x;
    const ey = tr.y1 + tr.vy1 * span - y;
    const err = Math.hypot(ex, ey);
    const own = skipHop ? skipHop(state, tr.id) : false;
    relax(tr, span);
    if (!own && (err > cutAt || (tr.plain && err > 0.5))) {
      reset(tr, x, y, vx, vy, f);
      return;
    }
    if (soft && !tr.plain) {
      const most = soft.most;
      let took = false;
      if (!own && err > soft.slip) {
        const k = 1 - soft.slip / err;
        tr.ox += ex * k;
        tr.oy += ey * k;
        took = true;
      }
      const jx = tr.vx1 - vx;
      const jy = tr.vy1 - vy;
      const jolt = Math.hypot(jx, jy);
      // (Normal acceleration grows with the steps covered in one frame.)
      const free = soft.jolt * Math.max(1, span / step);
      if (jolt > free) {
        const k = 1 - free / jolt;
        tr.ovx += jx * k;
        tr.ovy += jy * k;
        took = true;
      }
      if (took) {
        const lim = own ? most : Math.max(most, soft.hop);
        const far = Math.hypot(tr.ox, tr.oy);
        if (far > lim) {
          tr.ox *= lim / far;
          tr.oy *= lim / far;
        }
        const carry = Math.hypot(tr.ovx, tr.ovy);
        const cap = most * soft.settle * 2.7;
        if (carry > cap) {
          tr.ovx *= cap / carry;
          tr.ovy *= cap / carry;
        }
        tr.settle = soft.settle / Math.max(1, Math.min(far, lim) / most);
        tr.soft = true;
      }
    }
    tr.x0 = tr.x1;
    tr.y0 = tr.y1;
    tr.f0 = tr.f1;
    tr.vx0 = tr.vx1;
    tr.vy0 = tr.vy1;
    tr.x1 = x;
    tr.y1 = y;
    tr.f1 = f;
    tr.vx1 = vx;
    tr.vy1 = vy;
    tr.span = span;
  }

  const tmp = { x: 0, v: 0 };
  function place(tr, lead, between) {
    if (between && !tr.plain) {
      const k = clamp(lead / step, 0, 1);
      const h = tr.span;
      // (A curve is used only where the end speeds explain the move.)
      const miss = Math.hypot(tr.x1 - tr.x0 - ((tr.vx0 + tr.vx1) / 2) * h, tr.y1 - tr.y0 - ((tr.vy0 + tr.vy1) / 2) * h);
      if (miss > cutAt) {
        tr.x = tr.x1;
        tr.y = tr.y1;
      } else if (miss < 0.05) {
        tr.x = hermite(tr.x0, tr.vx0, tr.x1, tr.vx1, h, k);
        tr.y = hermite(tr.y0, tr.vy0, tr.y1, tr.vy1, h, k);
      } else {
        tr.x = tr.x0 + (tr.x1 - tr.x0) * k;
        tr.y = tr.y0 + (tr.y1 - tr.y0) * k;
      }
      tr.vx = tr.vx0 + (tr.vx1 - tr.vx0) * k;
      tr.vy = tr.vy0 + (tr.vy1 - tr.vy0) * k;
      tr.facing = lerpAngle(tr.f0, tr.f1, k);
      return;
    }
    tr.x = tr.x1 + tr.vx1 * lead;
    tr.y = tr.y1 + tr.vy1 * lead;
    tr.vx = tr.vx1;
    tr.vy = tr.vy1;
    tr.facing = tr.f1;
    if (tr.plain) return;
    // Facing goes on turning for half a step at most and only at a turning rate a body has.
    const turn = angleBetween(tr.f0, tr.f1) / tr.span;
    if (turn !== 0 && Math.abs(turn) < 15) tr.facing = tr.f1 + turn * Math.min(lead, step * 0.5);
    if (tr.soft) {
      tmp.x = tr.ox;
      tmp.v = tr.ovx;
      tr.x += spring(tmp, 0, tr.settle, lead);
      tr.vx += tmp.v;
      tmp.x = tr.oy;
      tmp.v = tr.ovy;
      tr.y += spring(tmp, 0, tr.settle, lead);
      tr.vy += tmp.v;
    }
  }

  function tick(t, fresh) {
    frame.cut = fresh;
    frame.dt = fresh ? 0 : Math.max(0, t - frame.t);
    frame.t = t;
    return frame;
  }

  return {
    // The latest sampled frame.
    frame,
    get: (id) => byId.get(id) || null,
    // Forget everything: the next sample is a cut.
    reset() {
      of = null;
    },

    // Live play. `state` is the simulation after its last step; `lead` is
    // the seconds since that step (flow.lead). Safe to call again with the
    // same inputs.
    sample(state, lead = 0, { cut = false } = {}) {
      lead = clamp(num(lead), 0, step * 3);
      const t = num(state.t);
      const lost = mode !== "between" ? 0 : step;
      let fresh = cut || of !== state.offense || stream !== "live" || !state.offense || tracks.length !== state.offense.length + state.defense.length;
      // (The play's clock starts again at the snap, which is no cut.)
      const snapped = !fresh && lastPhase === "presnap" && state.phase !== "presnap";
      if (!fresh && !snapped && (t < lastT - 1e-9 || t - lastT > 0.25)) fresh = true;
      if (fresh) bind(state, "live");
      else if (snapped) {
        for (const tr of tracks) reset(tr, tr.player.x, tr.player.y, num(tr.player.vx), num(tr.player.vy), num(tr.player.facing));
        lastT = t;
      }
      for (const tr of tracks) {
        const plain = exact ? !!exact(tr.player) : false;
        if (plain && !tr.plain) reset(tr, tr.x1, tr.y1, tr.vx1, tr.vy1, tr.f1);
        tr.plain = plain;
      }
      const span = fresh ? 0 : t - lastT;
      const b = state.ball || {};
      const air = b.state === "air";
      const bx = num(b.x);
      const by = num(b.y);
      const bz = num(b.z);
      if (span > 1e-9) {
        for (const tr of tracks) advance(state, tr, span);
        const jump = air !== ballWas.air || Math.hypot(bx - ballWas.x, by - ballWas.y, bz - ballWas.z) > 4;
        stepBall(bx, by, bz, air, jump ? 0 : span);
      } else if (fresh || snapped) stepBall(bx, by, bz, air, 0);
      else {
        // Something moved outside a step.
        if (bx !== ballWas.x || by !== ballWas.y || bz !== ballWas.z || air !== ballWas.air) stepBall(bx, by, bz, air, 0);
        for (const tr of tracks) {
          const p = tr.player;
          if (p.x !== tr.x1 || p.y !== tr.y1 || num(p.vx) !== tr.vx1 || num(p.vy) !== tr.vy1) reset(tr, p.x, p.y, num(p.vx), num(p.vy), num(p.facing));
          else if (Number.isFinite(p.facing)) tr.f1 = p.facing;
        }
      }
      lastT = t;
      lastPhase = state.phase;
      const between = lost > 0;
      for (const tr of tracks) place(tr, lead, between);
      const now = between ? t - step + Math.min(lead, step) : t + lead;
      ball.air = air;
      if (!(air && arcAt(b, now, ball))) {
        if (between) {
          const k = Math.min(1, lead / step);
          ball.x = ballWas.px + (bx - ballWas.px) * k;
          ball.y = ballWas.py + (by - ballWas.py) * k;
          ball.z = ballWas.pz + (bz - ballWas.pz) * k;
        } else {
          const l = Math.min(lead, step);
          ball.x = bx + ballWas.vx * l;
          ball.y = by + ballWas.vy * l;
          ball.z = Math.max(0, bz + ballWas.vz * l);
        }
        ball.vx = ballWas.vx;
        ball.vy = ballWas.vy;
        ball.vz = ballWas.vz;
      }
      return tick(now, fresh || snapped);
    },

    // A recorded play. `frames` is app.frames and `tape` is flow.tape or
    // flow.loopTape ({ step, fraction }). Both ends of the move are known,
    // so there is no delay. Returns null when the frames don't fit `state`.
    sampleTape(state, frames, tape, { cut = false } = {}) {
      if (!frames || !frames.length || !tape) return null;
      const n = state.offense.length + state.defense.length;
      const i = clamp(Math.floor(tape.step) || 0, 0, frames.length - 1);
      const A = frames[i];
      const B = frames[i + 1] || A;
      if (A.length !== n * SLOTS + 5 || B.length !== A.length) return null;
      const k = A === B ? 0 : clamp(num(tape.fraction), 0, 1);
      const fresh = cut || of !== state.offense || stream !== "tape" || tracks.length !== n;
      if (fresh) bind(state, "tape");
      // The way a player was really going into step j, for moves the
      // recorded speed doesn't explain.
      const P = frames[i - 1] || A;
      const N = frames[i + 2] || B;
      for (const tr of tracks) {
        const o = tr.index * SLOTS;
        const dx = B[o] - A[o];
        const dy = B[o + 1] - A[o + 1];
        const far = Math.hypot(dx, dy);
        tr.vx1 = B[o + 3];
        tr.vy1 = B[o + 4];
        if (Math.hypot(dx - ((A[o + 3] + B[o + 3]) / 2) * step, dy - ((A[o + 4] + B[o + 4]) / 2) * step) < 0.04) {
          tr.x = hermite(A[o], A[o + 3], B[o], B[o + 3], step, k);
          tr.y = hermite(A[o + 1], A[o + 4], B[o + 1], B[o + 4], step, k);
        } else if (far > cutAt || (skipHop && skipHop(state, tr.id, (i + 2) * step))) {
          // A jump the simulation made in one step is taken at its end.
          tr.x = A[o] + A[o + 3] * step * k;
          tr.y = A[o + 1] + A[o + 4] * step * k;
        } else {
          const cap = (v) => clamp(v, -15, 15);
          const ax = cap(P === A ? dx / step : (B[o] - P[o]) / (2 * step));
          const ay = cap(P === A ? dy / step : (B[o + 1] - P[o + 1]) / (2 * step));
          const cx = cap(N === B ? dx / step : (N[o] - A[o]) / (2 * step));
          const cy = cap(N === B ? dy / step : (N[o + 1] - A[o + 1]) / (2 * step));
          tr.x = hermite(A[o], ax, B[o], cx, step, k);
          tr.y = hermite(A[o + 1], ay, B[o + 1], cy, step, k);
        }
        tr.vx = A[o + 3] + (B[o + 3] - A[o + 3]) * k;
        tr.vy = A[o + 4] + (B[o + 4] - A[o + 4]) * k;
        tr.facing = lerpAngle(A[o + 2], B[o + 2], k);
      }
      const o = n * SLOTS;
      const now = (i + 1 + k) * step;
      ball.air = A[o + 3] === 1;
      const u = A[o + 3] === B[o + 3] && Math.hypot(B[o] - A[o], B[o + 1] - A[o + 1]) < 4 ? k : 0;
      ball.x = A[o] + (B[o] - A[o]) * u;
      ball.y = A[o + 1] + (B[o + 1] - A[o + 1]) * u;
      ball.z = A[o + 2] + (B[o + 2] - A[o + 2]) * u;
      const go = A[o + 3] === B[o + 3] ? 1 / step : 0;
      ball.vx = (B[o] - A[o]) * go;
      ball.vy = (B[o + 1] - A[o + 1]) * go;
      ball.vz = (B[o + 2] - A[o + 2]) * go;
      return tick(now, fresh);
    },
  };
}

// One angle that changes only on simulation steps (where the QB looks),
// drawn between them. sample() runs it one step behind: an angle has no
// speed to carry it on by, and carrying one on would overshoot where it
// stops. With `sweep` (a spring rate, 1/s) sudden turns are swept through
// as well. Call once a display frame.
export function createAngleTrack({ step = STEP, sweep = 0 } = {}) {
  let of = null;
  let at = 0;
  let then = 0;
  let a = 0;
  let b = 0;
  const sw = { x: 0, v: 0 };
  return {
    sample(key, t, angle, lead, cut = false) {
      const now = t + lead;
      if (cut || key !== of || t < at - 1e-9 || t - at > 0.25) {
        a = b = sw.x = angle;
        sw.v = 0;
      } else if (t > at + 1e-9) {
        a = b;
        b = angle;
      } else if (angle !== b) {
        a = b = angle;
      }
      of = key;
      at = t;
      const dt = clamp(now - then, 0, 0.1);
      then = now;
      const v = Math.abs(angleBetween(a, b)) > 1.2 ? b : lerpAngle(a, b, clamp(lead / step, 0, 1));
      if (!sweep) return v;
      sw.x = angleBetween(0, springAngle(sw, v, sweep, dt));
      return sw.x;
    },
  };
}

// Frame pacing. A browser's frame stamps wobble by a millisecond or two
// (Safari rounds them to whole ones) while the screen shows frames evenly.
// next(gapMs) returns an evened-out gap: while frames keep close to one
// rhythm each gets that rhythm's length, and what was held back is paid in
// slowly, so the total stays the real time. A gap well off the rhythm (a
// dropped frame, a stall) passes through whole, and so does a run of stamps
// that were exact to begin with.
export function createFrameClock({ window: size = 24 } = {}) {
  const seen = [];
  const order = [];
  const up = (p, q) => p - q;
  let owed = 0; // ms received and not yet handed out
  let steady = 0;
  return {
    reset() {
      seen.length = 0;
      owed = 0;
      steady = 0;
    },
    next(gap) {
      if (!(gap > 0)) return 0;
      if (gap < 3 || gap > 50) {
        seen.length = 0;
        steady = 0;
        const out = Math.max(0, gap + owed);
        owed = 0;
        return out;
      }
      seen.push(gap);
      if (seen.length > size) seen.shift();
      if (seen.length < 8) {
        const out = gap + owed;
        owed = 0;
        return Math.max(0, out);
      }
      const sorted = order;
      sorted.length = 0;
      for (const g of seen) sorted.push(g);
      sorted.sort(up);
      const mid = sorted[sorted.length >> 1];
      const tol = Math.min(3.5, mid * 0.3);
      let sum = 0;
      let n = 0;
      let lo = Infinity;
      let hi = 0;
      for (const g of seen) {
        if (Math.abs(g - mid) > tol) continue;
        sum += g;
        n++;
        if (g < lo) lo = g;
        if (g > hi) hi = g;
      }
      const rhythm = sum / n;
      const off = Math.abs(gap - rhythm) > tol || n < seen.length * 0.75;
      steady = off ? 0 : steady + 1;
      if (off || steady < 4 || (hi - lo < 0.02 && Math.abs(owed) < 0.02)) {
        const out = Math.max(0.01, gap + owed);
        owed = 0;
        return out;
      }
      owed += gap - rhythm;
      if (Math.abs(owed) > 8) {
        const out = Math.max(0.01, rhythm + owed);
        owed = 0;
        return out;
      }
      const pay = clamp(owed * 0.08, -rhythm * 0.05, rhythm * 0.05);
      owed -= pay;
      return rhythm + pay;
    },
  };
}

// How near where his eyes were a camera has to be to go with him (yards).
// Once he has steered out of his drop himself (state.free) the view may
// stand a step off his eyes while it closes on them, and goes with him all
// the way, so that it doesn't jump when it comes within `near`.
export function seatedWithin(frame, near) {
  const s = frame && frame.state;
  return s && s.free && s.phase !== "presnap" && !frame.replay && !frame.tape && !frame.cut ? 3 : near;
}

// Steadies a camera in a player's head. His body goes where it goes without
// delay; how his head sits over it follows gently, so a change of pose
// doesn't throw the view. `by` is the eye offset from the body; place()
// returns the steady one, within `most` yards of it. With `on` false the
// offset is passed through (easing back onto it if it had been steadied).
export function createSteadyEye({ w = 14, most = 0.15 } = {}) {
  const x = createFollow();
  const y = createFollow();
  const out = [0, 0];
  let loose = 0;
  return {
    place(dx, dy, dt, on, cut = false) {
      if (cut || (!on && loose <= 0)) {
        followSet(x, dx);
        followSet(y, dy);
        loose = 0;
      } else if (on) {
        loose = 1;
        followTo(x, dx, w, dt);
        followTo(y, dy, w, dt);
        const ex = dx - x.out.x;
        const ey = dy - y.out.x;
        const far = Math.hypot(ex, ey);
        if (far > most) {
          const k = 1 - most / far;
          x.out.x += ex * k;
          x.mid.x += ex * k;
          y.out.x += ey * k;
          y.mid.x += ey * k;
        }
      } else {
        const before = smoothstep(loose);
        loose = Math.max(0, loose - dt * 6);
        const mix = before > 0 ? smoothstep(loose) / before : 0;
        followSet(x, dx + (x.out.x - dx) * mix);
        followSet(y, dy + (y.out.x - dy) * mix);
      }
      out[0] = x.out.x;
      out[1] = y.out.x;
      return out;
    },
  };
}
const smoothstep = (u) => u * u * (3 - 2 * u);
