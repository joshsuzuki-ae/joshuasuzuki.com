import { tackleAt, tackleFall, holdsCarrier, recordAt, missFall } from "../app/play-moment.js";

// What the 2D figures take from a snap on the measured bodies: the moment
// being drawn, who has the ball then, and how the tackle, a missed tackle,
// a move or the windup bend the pose.

export const BODY = {
  flat: 1.45, // radians a man on the ground has fallen
  drive: 0.16, // share of the fall he leans in while fighting for yards
  grip: 0.15, // seconds to get hold of the carrier
  stance: 0.7, // longest a man waits in his stance after the snap
  windup: 0.15,
  mesh: 0.25, // seconds either side of an exchange that arms reach out
  lean: 0.02, // lean per yd/s² of acceleration
  maxLean: 0.12,
};

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const mix = (a, b, k) => a + (b - a) * k;
const ease = (u) => u * u * (3 - 2 * u);

// { t, phase, carrier, held, air, live } for the moment drawn, or null on a
// snap without the measured bodies. `tape` is snap-flow's, on a replay.
export function bodyMoment(state, tape = null, replay = false) {
  if (!state || state.physics !== 2 || state.phase === "presnap") return null;
  if (replay && !tape) return null;
  const t = tape ? tape.t : state.t;
  const phase = tape ? tape.phase : state.phase;
  const ti = state.throwInfo;
  const out = state.handoffT ?? (ti ? ti.t : Infinity);
  const held = tape ? t < out : state.ball.state === "held";
  return { t, phase, held, air: tape ? phase === "air" : state.ball.state === "air", carrier: tape && (held || phase === "air") ? null : state.carrier, live: !tape };
}

// Whether he is still in his stance just after the snap.
export function waitsInStance(p, state, m) {
  if (m.phase !== "live" || m.t > BODY.stance || Math.hypot(p.vx, p.vy) > 0.6) return false;
  if (p === state.qb) return !!state.clock && m.t < state.clock.dropStart;
  return m.t < (p.startAt ?? 0.15);
}

// How far into the windup the QB is (0 to 1), or -1.
export function windup(state, m) {
  if (!m.held) return -1;
  const q = state.throwQueue;
  const ti = state.throwInfo;
  let at = null;
  if (m.live) at = q && q.releaseT !== undefined ? q.releaseT : null;
  else if (ti && !ti.throwaway && ti.windT !== undefined && ti.windT < ti.t) at = ti.t;
  if (at === null || at - m.t > BODY.windup) return -1;
  return clamp01(1 - (at - m.t) / BODY.windup);
}

function turnTo(o, a) {
  o.F = [Math.cos(a), Math.sin(a)];
  o.R = [Math.sin(a), -Math.cos(a)];
}

// Bends pose `o` (figures.js) for this moment.
export function bendPose(o, p, state, m) {
  const t = m.t;
  const T = tackleAt(state, t);
  const miss = missFall(state, p.id, t);
  if (miss >= 0) o.fall = BODY.flat * ease(miss);
  else if (p.down > 0 && state.misses && state.misses.some((r) => r.id === p.id)) o.fall = 0;

  if (m.live && p.kin && !T) o.lean += Math.max(-BODY.maxLean, Math.min(BODY.maxLean, (p.kin.accel || 0) * BODY.lean));

  if (T && (p.id === T.carrier || holdsCarrier(T, p.id, t))) {
    const carrier = p.id === T.carrier;
    const c = state.byId[T.carrier];
    const grip = clamp01((t - T.t0) / BODY.grip);
    const fall = ease(tackleFall(state, p.id, t));
    const low = T.kind === "drag" || T.kind === "dive";
    o.hipZ = mix(o.hipZ, low ? 0.74 : 0.84, grip);
    o.shZ = mix(o.shZ, low ? 1.2 : 1.4, grip);
    o.amp *= 1 - 0.5 * grip;
    o.width = mix(o.width, 0.2, grip);
    if (carrier) {
      o.lean = mix(o.lean, T.kind === "sack" ? -0.12 : 0.3, grip);
      o.hands = [[0.3, -0.06, o.shZ - 0.25], [0.3, 0.14, o.shZ - 0.3]];
    } else {
      o.lean = mix(o.lean, 0.4, grip);
      const z = o.shZ - (low ? 0.35 : 0.2);
      o.hands = [[0.7, -0.2, z], [0.7, 0.2, z]];
      if (c && Math.hypot(c.x - p.x, c.y - p.y) > 0.05) turnTo(o, Math.atan2(c.y - p.y, c.x - p.x));
    }
    const pre = carrier ? BODY.drive * grip * clamp01((t - T.t0) / Math.max(0.1, T.fallT - T.t0)) : low ? 0.3 * grip : 0;
    o.fall = BODY.flat * Math.max(pre, fall);
    return o;
  }
  if (miss >= 0) return o;

  const mv = recordAt(state.moves, p.id, t);
  if (mv) {
    const u = clamp01((t - mv.t0) / Math.max(0.1, mv.t1 - mv.t0));
    const k = Math.sin(Math.PI * u);
    // side +1 is to his left; body space counts right.
    const right = mv.side > 0 ? -1 : 1;
    if (mv.kind === "spin") turnTo(o, p.facing + (mv.side > 0 ? 1 : -1) * Math.PI * 2 * ease(u));
    else if (mv.kind === "stiff") {
      // (He moves away from the defender, so the arm goes the other way.)
      const arm = [0.62, -right * 0.55, 1.4];
      o.hands = right > 0 ? [arm, [0.16, 0.2, 1.16]] : [[0.16, -0.2, 1.16], arm];
    } else {
      o.hipZ -= 0.14 * k;
      o.shZ -= 0.14 * k;
      o.width += 0.14 * k;
      turnTo(o, p.facing + (mv.side > 0 ? 0.45 : -0.45) * k);
    }
    return o;
  }

  const b = recordAt(state.breakdowns, p.id, t);
  if (b) {
    const k = clamp01((t - b.t0) / 0.15) * (m.live ? 1 : clamp01((b.t1 - t) / 0.15));
    o.hipZ = mix(o.hipZ, 0.8, k);
    o.shZ = mix(o.shZ, 1.36, k);
    o.width = mix(o.width, 0.24, k);
    o.lean = mix(o.lean, 0.26, k);
    if (k > 0.4) o.hands = [[0.4, -0.34, 1.1], [0.4, 0.34, 1.1]];
    return o;
  }

  if (p === state.qb) {
    const w = windup(state, m);
    if (w >= 0) {
      o.hands = [[0.3, -0.2, 1.3], [mix(0.22, -0.18, w), mix(0.06, 0.26, w), mix(1.36, 1.98, w)]];
      o.lean = mix(o.lean, -0.04, w);
      return o;
    }
  }
  const M = state.mesh;
  if (M && Math.abs(t - M.t) < BODY.mesh && (p === state.qb || (p.id === M.rb && M.kind !== "fake"))) {
    if (p === state.qb) o.hands = [[0.55, -0.08, 1.1], [0.55, 0.08, 1.12]];
    else o.hands = [[0.3, -0.05, 1.3], [0.3, 0.05, 1.0]];
  }
  return o;
}

// Where the held ball is drawn: on its way from the center, in the cocked
// hand, or going down with the man who has it. `at` is the usual hold.
export function ballAt(at, p, state, m) {
  const t = m.t;
  const snap = state.clock ? state.clock.snap : 0;
  if (p === state.qb && m.held && snap > 0.15 && t < snap) {
    const u = clamp01(t / snap);
    return { x: mix(state.ballX, at.x, u), y: mix(state.los - 0.3, at.y, u), z: mix(0.25, at.z, u) + 0.25 * Math.sin(Math.PI * u) };
  }
  const F = [Math.cos(p.facing), Math.sin(p.facing)];
  if (p === state.qb) {
    const w = windup(state, m);
    if (w >= 0) {
      const f = mix(0.27, -0.14, w);
      const r = mix(0, 0.26, w);
      return { x: p.x + F[0] * f + F[1] * r, y: p.y + F[1] * f - F[0] * r, z: mix(at.z, 2.0, w) };
    }
  }
  const fall = tackleFall(state, p.id, t);
  if (fall > 0) {
    const a = BODY.flat * ease(fall);
    const f = 0.2 * Math.cos(a) + at.z * Math.sin(a);
    return { x: p.x + F[0] * f, y: p.y + F[1] * f, z: Math.max(0.2, at.z * Math.cos(a)) };
  }
  return at;
}
