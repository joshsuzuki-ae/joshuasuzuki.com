// Inertialized handovers. At a switch the difference between the pose being
// shown and the new one is kept as an offset, together with the difference
// in speed, and decays on top of the new motion. Limbs carry on moving.
import { B, BONES, NB, SIDES, upright, solveLimb } from "./rig.js";
import { len, add, sub, mul, madd, mix, lerp, wrap, cross, norm, reject, qm, qi, qrot, qrv, rv, slerp, clampLen, smoother, smooth } from "./math.js";

const PAR = BONES.map((b) => b.parent);

function locals(P) {
  const L = [null, P.q[1]];
  for (let i = 2; i < NB; i++) L[i] = qm(qi(P.q[PAR[i]]), P.q[i]);
  return L;
}
const sock = (P) => qrot(qi(P.q[B.hand_r]), sub(P.p[B.socket_ball], P.p[B.hand_r]));

// Angular velocity taking a to b over h.
const spin = (a, b, h) => mul(rv(qm(b, qi(a))), 1 / h);

const ENDS = SIDES.flatMap((S) => [S.leg, S.arm]);
const bend = (P, L) => {
  const n = norm(sub(P.p[L.c], P.p[L.a]));
  return norm(madd(reject(sub(P.p[L.b], P.p[L.a]), n), cross(n, qrot(P.q[L.a], L.H)), 0.03));
};

// A critically damped decay, x(t) = (x0 + (v0 + w x0) t) e^(-w t), that
// still reaches exactly zero by `dur`. With `ends`, hands and feet carry
// their offsets through space and the limbs are solved to follow, which
// keeps feet above the ground. With `wide`, an arm that has far to swing,
// as on a catch right before a hit, takes up to that many times as long.
export function createInertia(dur = 0.35, { wide = 0, stiff = 5.5, maxV = 14, maxLin = 6, ends = false, soft = 0.4 } = {}) {
  let X = null, t = 0, slow = null, span = dur;
  const w = stiff / dur;
  const decay = (u) => {
    // The pull comes on softly, so limbs do not jerk.
    const om = w * lerp(1 - soft, 1.1, smooth(u / (dur * 0.6))), e = Math.exp(-om * u) * (1 - smoother((u - dur * 0.4) / (dur * 0.6)));
    return [(1 + om * u) * e, u * e];
  };
  const api = {
    get on() { return !!X; },
    get left() { return X ? 1 - smoother(t / dur) : 0; },
    // `from` and `to` show the same instant. `fromV` and `toV` are
    // [earlier, later] pairs, one step apart, giving each side's speed.
    // With `ahead` that instant was one step ago, so the first output
    // already carries on.
    // With `toward`, the direction of the other man, speed into him is
    // absorbed several times faster, so that the two do not run together.
    start(from, to, { fromV = null, toV = null, ahead = false, h = 1 / 60, toward = null } = {}) {
      const cap = (v, share = 1) => {
        if (!toward) return clampLen(v, maxLin);
        const c = Math.max(0, v[0] * toward[0] + v[1] * toward[1]) * share, r = clampLen([v[0] - c * toward[0], v[1] - c * toward[1], v[2]], maxLin);
        r.stop = c;
        return r;
      };
      const A = locals(from), C = locals(to), A0 = fromV && fromV.map(locals), C0 = toV && toV.map(locals);
      const r = [null], v = [null];
      for (let i = 1; i < NB; i++) {
        r[i] = rv(qm(A[i], qi(C[i])));
        const va = A0 ? spin(A0[0][i], A0[1][i], h) : [0, 0, 0], vc = C0 ? spin(C0[0][i], C0[1][i], h) : [0, 0, 0];
        v[i] = clampLen(sub(va, vc), maxV);
      }
      const p = sub(from.p[1], to.p[1]);
      const pv = cap(sub(fromV ? mul(sub(fromV[1].p[1], fromV[0].p[1]), 1 / h) : [0, 0, 0], toV ? mul(sub(toV[1].p[1], toV[0].p[1]), 1 / h) : [0, 0, 0]));
      const E = ends ? ENDS.map((L, i) => {
        const c = L.c, vel = (V) => (V ? mul(sub(V[1].p[c], V[0].p[c]), 1 / h) : [0, 0, 0]), ang = (V) => (V ? spin(V[0].q[c], V[1].q[c], h) : [0, 0, 0]);
        return { L, foot: i % 2 === 0, p: sub(from.p[c], to.p[c]), v: cap(sub(vel(fromV), vel(toV)), 0.6), r: rv(qm(from.q[c], qi(to.q[c]))), w: clampLen(sub(ang(fromV), ang(toV)), maxV), low: from.p[c][2], bend: bend(from, L) };
      }) : null;
      X = { r, E, v, p, pv, toward, root: sub(from.root, to.root), yaw: wrap(from.yaw - to.yaw), s0: sock(from), c0: from.curl.slice() };
      t = ahead ? h : 0;
      slow = null; span = dur;
      if (wide) for (const S of SIDES) {
        const far = len(r[S.arm.a]) + 0.5 * len(r[S.arm.b]) + 0.3 * (len(r[2]) + len(r[3]) + len(r[4]));
        const k = 1 + (wide - 1) * smooth((far - 1.8) / 2.2);
        if (k <= 1) continue;
        slow = slow || new Float64Array(NB).fill(1);
        for (const i of [S.arm.a, S.arm.b, S.hand, S.fingers]) slow[i] = k;
        if (S.i) slow[B.socket_ball] = k;
        span = Math.max(span, dur * k);
      }
    },
    // Writes `to` plus what is left of the offset into `out`.
    apply(out, to, h = 1 / 60) {
      if (!X) return out === to ? out : out.copy(to);
      if (t >= span) { X = null; return out.copy(to); }
      const [k1, k2] = decay(Math.min(t, dur)), g = k1;
      const f = (x, v, a = k1, b = k2) => [x[0] * a + v[0] * b, x[1] * a + v[1] * b, x[2] * a + v[2] * b];
      const turn = (i) => {
        if (!slow || slow[i] === 1) return f(X.r[i], X.v[i]);
        const [a, b] = decay(Math.min(dur, t / slow[i]));
        return f(X.r[i], X.v[i], a, b * slow[i]);
      };
      const lin = (x, v) => (v.stop ? madd(f(x, v), [X.toward[0], X.toward[1], 0], v.stop * k2 * Math.exp(-3.5 * w * t)) : f(x, v));
      const C = locals(to), s1 = sock(to), T = out === to ? to.clone() : to;
      if (out.k !== T.k || out.build !== T.build) { out.k = T.k; out.build = T.build; out.mass = T.mass; }
      out.root = madd(T.root, X.root, g); out.root[2] = 0;
      out.yaw = T.yaw + X.yaw * g;
      out.q[0] = upright(out.yaw); out.p[0] = out.root.slice();
      out.p[1] = add(T.p[1], lin(X.p, X.pv));
      out.q[1] = qm(qrv(f(X.r[1], X.v[1])), C[1]);
      for (let i = 2; i < NB; i++) {
        out.q[i] = qm(out.q[PAR[i]], qm(qrv(turn(i)), C[i]));
        if (i === B.socket_ball) out.p[i] = add(out.p[PAR[i]], qrot(out.q[PAR[i]], mix(s1, X.s0, g)));
        else out.place(i);
      }
      if (X.E && t > 0) {
        const keep = smooth(t / 0.08) * smooth((dur - t) / (dur * 0.35));
        for (const E of X.E) {
          const L = E.L, c = L.c, kid = c + 1, right = c === B.hand_r;
          const at = add(T.p[c], lin(E.p, E.v));
          if (E.foot) at[2] = Math.max(at[2], Math.min(E.low, T.p[c][2]));
          const q0 = out.q[c], kq = qm(qi(q0), out.q[kid]), a0 = out.q[L.a], b0 = out.q[L.b];
          const bq = right ? qm(qi(q0), out.q[B.socket_ball]) : null, bp = right ? sock(out) : null;
          // Take the pole between the two poses' own and turn it gradually.
          const n = norm(sub(at, out.p[L.a])), want = norm(reject(mix(bend(T, L), E.bend, g), n), bend(out, L)), was = E.pole && reject(E.pole, n);
          const pole = E.pole = was ? norm(add(was, clampLen(sub(want, was), 0.2)), want) : want;
          solveLimb(out, L, mix(out.p[c], at, keep), pole, 0.01);
          const on = keep;
          out.q[L.a] = slerp(a0, out.q[L.a], on); out.q[L.b] = slerp(b0, out.q[L.b], on);
          out.place(L.b); out.place(c);
          out.q[c] = slerp(q0, qm(qrv(f(E.r, E.w)), T.q[c]), keep);
          out.q[kid] = qm(out.q[c], kq); out.place(kid);
          if (right) { out.q[B.socket_ball] = qm(out.q[c], bq); out.p[B.socket_ball] = add(out.p[c], qrot(out.q[c], bp)); }
        }
      }
      out.curl = [lerp(T.curl[0], X.c0[0], g), lerp(T.curl[1], X.c0[1], g)];
      out.grip = g > 0.5 ? [null, null] : T.grip.slice();
      out.planted = g < 0.2 ? T.planted.slice() : [false, false];
      t += h;
      return out;
    },
    stop() { X = null; },
  };
  return api;
}
