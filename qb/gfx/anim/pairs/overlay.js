// Edits laid over whatever pose a man already has: bracing for a hit that
// may not come, reaching in as the extra man, stepping clear of bodies.
// An edit is plain numbers, so it can be recorded and laid over any pose
// again.
//
//   e = { role: "rush" | "brace", w, tx, ty, reach, dx, dy }
//   tx, ty  the spot he reacts to      reach  0..1, arms out toward it
//   dx, dy  how far he is held off his own spot
import { B, BONES, NB, SIDES, Pose, solveLimb, fwdOf, sockTo } from "./rig.js";
import * as K from "./scratch.js";
import { add, sub, mul, madd, mix, norm, cross, clamp, reject, qm, qi, qa, qrot, qrv, slerp, sat, wrap, ramp, spring, dir } from "./math.js";

// How imminent a hit by `d` on carrier `c` looks: 0..1 from the gap, how
// fast it closes and whether their paths actually meet.
export function threat(c, d) {
  const rx = c.x - d.x, ry = c.y - d.y, gap = Math.hypot(rx, ry);
  if (gap > 7 || gap < 1e-3) return 0;
  const vx = d.vx - c.vx, vy = d.vy - c.vy, close = (vx * rx + vy * ry) / gap;
  if (close < 0.5) return 0;
  const v2 = vx * vx + vy * vy, tc = Math.max(0, (vx * rx + vy * ry) / v2);
  const miss = Math.hypot(rx - vx * tc, ry - vy * tc);
  const eta = Math.max(0, gap - 0.8) / close;
  return (1 - ramp(eta, 0.1, 0.6)) * (1 - ramp(miss, 0.9, 2.0)) * ramp(close, 0.8, 2.5) * (1 - ramp(gap, 4.5, 7));
}

// Follows a goal: quick to come on, slower to let go, and tiring when the
// hit it waits for never lands.
export const createAnticipation = () => ({ x: 0, v: 0, held: 0 });
export function anticipate(s, goal, dt) {
  s.held = goal > 0.5 ? s.held + dt : Math.max(0, s.held - dt * 0.7);
  const g = goal * (1 - 0.7 * ramp(s.held, 0.6, 1.2));
  return sat(spring(s, g, g > s.x ? 16 : 8, dt));
}

const PAR = BONES.map((b) => b.parent);
const bendOf = (P, L) => { const n = K.norm(K.sub(P.p[L.c], P.p[L.a])); return K.norm(K.madd(K.reject(K.sub(P.p[L.b], P.p[L.a]), n), K.cross(n, K.qrot(P.q[L.a], L.H)), 0.04)); };
const SRC = new Pose(), DOWN = [0, 0, -1], LOW = [0, 0, -0.8], LOC = BONES.map(K.v4);

// Re-solves a limb toward `at`, fading in from the untouched pose so that
// a weight of zero changes nothing.
function limb(out, P, L, at, pole, w, kid) {
  const q0 = K.qm(K.qi(P.q[L.c]), P.q[kid]), ball = kid === B.fingers_r;
  const bq = ball ? K.qm(K.qi(P.q[L.c]), P.q[B.socket_ball]) : null, bp = ball ? K.qrot(K.qi(P.q[L.c]), K.sub(P.p[B.socket_ball], P.p[L.c])) : null;
  const a0 = out.q[L.a], b0 = out.q[L.b], c0 = out.q[L.c];
  solveLimb(out, L, at, pole, 0.01);
  const on = sat(w * 4);
  out.q[L.a] = slerp(a0, out.q[L.a], on); out.q[L.b] = slerp(b0, out.q[L.b], on);
  out.place(L.b); out.place(L.c);
  out.q[L.c] = kid === B.ball_l || kid === B.ball_r ? P.q[L.c] : slerp(K.qm(out.q[L.b], K.qm(K.qi(P.q[L.b]), P.q[L.c])), c0, 1 - on);
  out.q[kid] = qm(out.q[L.c], q0); out.place(kid);
  if (ball) { out.q[B.socket_ball] = qm(out.q[L.c], bq); out.p[B.socket_ball] = add(out.p[L.c], K.qrot(out.q[L.c], bp)); }
}

const soft = (a) => clamp(a, -1.2, 1.2) * (1 - ramp(Math.abs(a), 1.8, 3));

export function applyEdit(out, P, e) {
  const dx = e.dx || 0, dy = e.dy || 0, w = e.w || 0, reach = e.reach || 0;
  K.rewind();
  out.take(P);
  if (dx || dy) out.shift(K.vec(dx, dy, 0));
  if (w < 1e-3 && reach < 1e-3) return out;
  const src = dx || dy ? SRC.take(out) : P;
  const rush = e.role === "rush";
  let f = K.qrot(P.q[4], K.Z1);
  const face = Math.atan2(f[1], f[0]), to = Math.atan2(e.ty - src.p[1][1], e.tx - src.p[1][0]), off = wrap(to - face);
  const front = sat(Math.cos(off) * 0.7 + 0.5);
  // Turn toward him a little and tip the trunk. Turning fades out behind
  // him, where left and right meet.
  const ahead = 1 - ramp(Math.abs(off), 0.9, 2.4);
  const side = soft(off), twist = side * (rush ? 0.6 : 0.3) * w;
  const D = dir(rush ? face + twist : to), axis = [-D[1], D[0], 0];
  // The tackler lowers into the hit. The carrier leans into one he sees
  // and stiffens against one from behind.
  const lean = rush ? 0.3 * w : 0.16 * w * (front * 1.4 - 0.4), sink = (rush ? 0.09 : 0.06) * w * P.k;
  const L = LOC;
  for (let i = 2; i < NB; i++) K.qrelTo(L[i], P.q[PAR[i]], P.q[i]);
  const sock = sockTo(K.vec(0, 0, 0), P);
  out.p[1] = madd(src.p[1], DOWN, sink);
  const part = K.qm(K.qa(K.Z1, twist / 3), K.qrv(K.mul(axis, lean / 3)));
  for (let i = 2; i < NB; i++) {
    if (i <= 4) out.q[i] = qm(part, K.qm(out.q[PAR[i]], L[i]));
    else if (i === 5) { const q = K.qm(out.q[PAR[i]], L[i]); out.q[i] = qm(K.qm(K.qa(K.Z1, soft(off - twist) * 0.55 * w), K.qrv(K.mul(axis, -lean * 0.6))), q); }
    else if (i === 6 && !rush) out.q[i] = qm(K.qm(out.q[PAR[i]], L[i]), K.qa(K.X1, 0.25 * w));
    else out.q[i] = qm(out.q[PAR[i]], L[i]);
    if (i === B.socket_ball) out.p[i] = add(out.p[PAR[i]], K.qrot(out.q[PAR[i]], sock)); else out.place(i);
  }
  f = dir(face + twist);
  const left = [-f[1], f[0], 0];
  for (const S of SIDES) {
    if (sink > 1e-4) limb(out, src, S.leg, src.p[S.foot], bendOf(src, S.leg), sink * 30, S.ball);
    const so = out.p[S.arm.a], arm = (S.arm.lu + S.arm.ll) * P.k, hand = out.p[S.hand];
    const r = reach * ahead;
    if (rush && r > 1e-3) {
      // Arms reach along the way he has turned, however near the spot is.
      const dist = Math.hypot(e.tx - src.p[1][0], e.ty - src.p[1][1]) - 0.2 * P.k, low = (e.tz ?? 1.15 * P.k) - so[2];
      const along = Math.max(dist, 0.6 * P.k), d = K.norm([f[0] * along + left[0] * 0.05 * S.sg, f[1] * along + left[1] * 0.05 * S.sg, clamp(low, -0.8 * P.k, 0.1)]);
      const goal = K.madd(so, d, clamp(dist, arm * 0.6, arm * 0.9));
      limb(out, src, S.arm, K.mix(hand, goal, r), K.norm(K.add(K.add(K.mul(left, S.sg), LOW), K.mul(bendOf(src, S.arm), 0.3))), r, S.fingers);
    } else if (!rush && S.i === 0 && w > 1e-3) {
      // The free forearm comes up across the chest.
      const goal = K.madd(K.madd(K.madd(so, f, 0.3 * P.k), left, -0.12 * P.k), DOWN, 0.16 * P.k);
      const k = w * (0.35 + 0.45 * front);
      limb(out, src, S.arm, K.mix(hand, goal, k), K.norm(K.add(bendOf(src, S.arm), [left[0] * 0.5, left[1] * 0.5, -0.6])), k, S.fingers);
    }
  }
  return out;
}
