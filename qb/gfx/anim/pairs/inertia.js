// Inertialized handovers. At a switch the difference between the pose being
// shown and the new one is kept as an offset, together with the difference
// in speed, and decays on top of the new motion. Limbs carry on moving.
import { B, BONES, NB, SIDES, upright, sockTo } from "./rig.js";
import * as K from "./scratch.js";
import { createSteady } from "./steady.js";
import { dot, len, add, sub, mul, madd, mix, lerp, wrap, cross, norm, reject, qm, qi, qrot, qa, qrv, rv, slerp, qbetween, clampLen, smoother, smooth } from "./math.js";

const PAR = BONES.map((b) => b.parent);

function locals(P) {
  const L = [null, P.q[1]];
  for (let i = 2; i < NB; i++) L[i] = K.qrel(P.q[PAR[i]], P.q[i]);
  return L;
}
const sock = (P) => qrot(qi(P.q[B.hand_r]), sub(P.p[B.socket_ball], P.p[B.hand_r]));

// Angular velocity taking a to b over h.
const spin = (a, b, h) => mul(rv(qm(b, qi(a))), 1 / h);

const ENDS = SIDES.flatMap((S) => [S.leg, S.arm]);
// The way a limb bends, read off its hinge so that a straight limb has one too.
const hingeOf = (P, L) => qrot(P.q[L.a], L.H);
const bendNow = (P, L) => {
  const n = K.norm(K.sub(P.p[L.c], P.p[L.a]));
  return K.norm(K.madd(K.reject(K.sub(P.p[L.b], P.p[L.a]), n), K.cross(n, K.qrot(P.q[L.a], L.H)), 0.03));
};
const bend = (P, L) => { K.rewind(); return K.own3(bendNow(P, L)); };
// The same direction carried over to another line of reach `n`.
function bendFor(P, L, n) {
  const n0 = K.norm(K.sub(P.p[L.c], P.p[L.a])), b0 = bendNow(P, L);
  return K.norm(K.reject(K.qrot(K.qbetween(n0, n), b0), n), b0);
}

// How far the bend of a limb in `A` is turned from its bend in `C`.
function twistOf(A, C, L) {
  const n = norm(sub(A.p[L.c], A.p[L.a])), a = bend(A, L), c = bendFor(C, L, n);
  return Math.atan2(dot(cross(c, a), n), dot(c, a));
}

// Moves a limb's end to `to`, swinging each bone from where the rotations
// alone put it, so that a limb left where it is stays untouched. `give`
// is how far short of straight it starts to resist.
function reach(P, L, to, pole, give = 0.012) {
  const o = P.p[L.a], m0 = P.p[L.b], e0 = P.p[L.c], A = len(K.sub(m0, o)), C = len(K.sub(e0, m0));
  const d = K.sub(to, o), raw = len(d);
  if (raw < 1e-4 || A < 1e-4 || C < 1e-4 || len(K.sub(to, e0)) < 1e-5) return;
  const n = K.mul(d, 1 / raw), max = A + C - 1e-4, high = Math.max(len(K.sub(e0, o)), max - give * P.k);
  let r = Math.max(raw, Math.min(len(K.sub(e0, o)), (A + C) * 0.45));
  if (r > high) r = high + (Math.max(high, max) - high) * (1 - Math.exp(-(r - high) / Math.max(1e-5, max - high)));
  r = Math.min(r, Math.max(max, len(K.sub(e0, o))));
  const x = (A * A - C * C + r * r) / (2 * r), h = Math.sqrt(Math.max(0, A * A - x * x));
  const m = madd(K.madd(o, n, x), K.norm(K.reject(pole, n), bendNow(P, L)), h), e = madd(o, n, r);
  const u0 = K.mul(K.sub(m0, o), 1 / A), l0 = K.mul(K.sub(e0, m0), 1 / C);
  P.q[L.a] = qm(K.qbetween(u0, K.norm(K.sub(m, o), u0)), P.q[L.a]);
  P.q[L.b] = qm(K.qbetween(l0, K.norm(K.sub(e, m), l0)), P.q[L.b]);
  P.p[L.b] = m; P.p[L.c] = e;
}

// A critically damped decay, x(t) = (x0 + (v0 + w x0) t) e^(-w t), that
// still reaches exactly zero by `dur`. With `ends`, hands and feet carry
// their offsets through space and the limbs are solved to follow, which
// keeps feet above the ground. With `steady`, the trunk's change of speed
// is held down too (steady.js). With `knees`, legs are kept from locking
// straight and snapping out of it. With `wide`, an arm that has far to swing,
// as on a catch right before a hit, takes up to that many times as long.
const DK = [0.5, 0.5];
const f3 = (x, v, a, b) => K.vec(x[0] * a + v[0] * b, x[1] * a + v[1] * b, x[2] * a + v[2] * b);
export function createInertia(dur = 0.35, { wide = 0, stiff = 5.5, maxV = 14, maxLin = 6, ends = false, soft = 0.4, steady = null, swing = 0.07, knees = false } = {}) {
  let X = null, t = 0, slow = null, span = dur;
  const hold = steady ? createSteady(steady) : null;
  const w = stiff / dur;
  const decay = (u) => {
    // The pull comes on softly, so limbs do not jerk.
    const om = w * lerp(1 - soft, 1.1, smooth(u / (dur * 0.6))), e = Math.exp(-om * u) * (1 - smoother((u - dur * 0.4) / (dur * 0.6)));
    DK[0] = (1 + om * u) * e; DK[1] = u * e;
    return DK;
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
        const goal = sub(from.p[c], from.p[L.a]), aim = sub(to.p[c], to.p[L.a]), most = len(sub(to.p[L.b], to.p[L.a])) + len(sub(to.p[c], to.p[L.b]));
        const chord = sub(aim, goal), close = len(madd(goal, chord, Math.min(1, Math.max(0, -dot(goal, chord) / (dot(chord, chord) || 1)))));
        const arc = smooth(((0.6) * most - close) / (0.25 * most)) * Math.min(1, len(chord) / (0.4 * most));
        const rel = (P) => sub(P.p[c], P.p[L.a]);
        return { L, foot: i % 2 === 0, arc, most, swing: rv(qbetween(norm(aim), norm(goal))), grown: len(goal) - len(aim),
          move: fromV ? clampLen(mul(sub(rel(fromV[1]), rel(fromV[0])), 1 / h), 16 * from.k) : [0, 0, 0],
          p: sub(from.p[c], to.p[c]), v: cap(mul(sub(vel(fromV), vel(toV)), toward ? 1 : 0.6), 0.6), goal, r: rv(qm(from.q[c], qi(to.q[c]))), w: clampLen(sub(ang(fromV), ang(toV)), maxV), low: from.p[c][2], pole: bend(from, L), n: norm(goal), twist: knees ? twistOf(from, to, L) : 0, tl: len(aim) };
      }) : null;
      X = { r, E, v, p, pv, toward, root: sub(from.root, to.root), yaw: wrap(from.yaw - to.yaw), s0: sock(from), c0: from.curl.slice() };
      t = ahead ? h : 0;
      if (hold) hold.start(from, fromV && fromV[0]);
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
      if (!X) return out === to ? out : out.take(to);
      if (t >= span) { X = null; return out.take(to); }
      decay(Math.min(t, dur));
      const k1 = DK[0], k2 = DK[1], g = k1;
      const f = (x, v, a = k1, b = k2) => f3(x, v, a, b);
      const turn = (i) => {
        if (!slow || slow[i] === 1) return f(X.r[i], X.v[i]);
        decay(Math.min(dur, t / slow[i]));
        return f(X.r[i], X.v[i], DK[0], DK[1] * slow[i]);
      };
      const lin = (x, v) => (v.stop ? K.madd(f(x, v), K.vec(X.toward[0], X.toward[1], 0), v.stop * k2 * Math.exp(-3.5 * w * t)) : f(x, v));
      K.rewind();
      const T = out === to ? to.clone() : to, s1 = sockTo(K.vec(0, 0, 0), T);
      if (out.k !== T.k || out.build !== T.build) { out.k = T.k; out.build = T.build; out.mass = T.mass; }
      out.root = madd(T.root, X.root, g); out.root[2] = 0;
      out.yaw = T.yaw + X.yaw * g;
      out.q[0] = upright(out.yaw); out.p[0] = out.root.slice();
      out.p[1] = add(T.p[1], lin(X.p, X.pv));
      out.q[1] = qm(K.qrv(f(X.r[1], X.v[1])), T.q[1]);
      for (let i = 2; i < NB; i++) {
        out.q[i] = qm(out.q[PAR[i]], K.qm(K.qrv(turn(i)), K.qrelTo(K.qi(T.q[i]), T.q[PAR[i]], T.q[i])));
        if (i === B.socket_ball) out.p[i] = add(out.p[PAR[i]], K.qrot(out.q[PAR[i]], K.mix(s1, X.s0, g)));
        else out.place(i);
      }
      if (hold && t > 0) hold.apply(out, smooth((t - dur * 0.6) / (dur * 0.38)));
      if (X.E && t > 0) {
        const last = smooth((dur - t) / (dur * 0.6)), keep = X.toward ? last * smooth(t / 0.1) : last, loose = 1.5 * (1 - last) ** 2;
        for (const E of X.E) {
          if (last <= 0) break;
          K.rewind();
          const L = E.L, c = L.c, kid = c + 1, right = c === B.hand_r, o = out.p[L.a], leg = knees && E.foot;
          // A foot's leftover speed dies away sooner, and it is never sent
          // further than the leg reaches.
          const off = leg ? f(E.p, E.v, k1, k2 * Math.exp(-2.5 * w * t)) : lin(E.p, E.v);
          const slack = leg ? 0.4 * (1 - last) ** 3 : loose, tl = leg ? len(K.sub(T.p[c], T.p[L.a])) : 0, most = Math.max(E.most, tl);
          let r = K.sub(K.add(T.p[c], off), o);
          if (hold && hold.off) r = K.add(r, hold.off);
          if (E.arc > 0) {
            // A wide swing goes round the shoulder or hip, where a straight
            // line would cut through it.
            const aim = K.sub(T.p[c], T.p[L.a]), spun = K.mul(K.qrot(K.qrv(K.mul(E.swing, g)), K.norm(aim)), Math.max(0.3 * E.most, Math.min(E.most, len(aim) + E.grown * g)));
            r = K.mix(r, K.madd(spun, K.madd(off, E.p, -g), 0.5), E.arc);
          }
          if (leg) r = K.clampLen(r, most);
          if (keep < 1) r = K.mix(K.sub(out.p[c], o), r, keep);
          // Its speed and any change of speed are held down for a while, so
          // that a swing cut short or a jump underneath takes a few steps.
          const u = h * 60, d = K.clampLen(K.sub(r, E.goal), (0.18 + slack) * T.k * u), on = K.mul(E.move, h);
          const goal = add(o, K.add(E.goal, K.add(on, K.clampLen(K.sub(d, on), (swing + slack) * T.k * u * u))));
          if (E.foot) goal[2] = Math.max(goal[2], Math.min(E.low, T.p[c][2]));
          if (leg) {
            // The knee opens and closes no faster than a knee can.
            const q = K.sub(goal, o), ql = len(q), was = len(E.goal), lim = (0.045 + slack) * T.k * u + Math.abs(tl - E.tl) * (1 - 0.6 * last);
            E.tl = tl;
            const nl = was + Math.max(-lim, Math.min(lim, Math.min(ql, most) - was));
            if (ql > 1e-4) for (let i = 0; i < 3; i++) goal[i] = o[i] + (q[i] * nl) / ql;
          }
          E.move = mul(K.sub(K.sub(goal, o), E.goal), 1 / h); E.goal = sub(goal, o);
          const q0 = out.q[c], kq = K.qm(K.qi(q0), out.q[kid]);
          const bq = right ? K.qm(K.qi(q0), out.q[B.socket_ball]) : null, bp = right ? sockTo(K.vec(0, 0, 0), out) : null;
          // Bend the way the rotations alone bend, turned no faster than a limb can.
          const n = norm(K.sub(goal, o), E.n);
          let pole;
          if (knees && E.foot) {
            // The knee settles onto the way the new pose bends it.
            const aim = bendFor(T, L, n);
            pole = E.pole = g > 0.01 ? qrot(K.qa(n, E.twist * g), aim) : K.own3(aim);
          } else {
            const want = bendFor(out, L, n);
            const was = K.norm(K.reject(K.qrot(K.qbetween(E.n, n), E.pole), n), want);
            pole = E.pole = norm(K.add(was, K.clampLen(K.sub(want, was), 0.15 + (1 - last) * 0.8)), want);
          }
          E.n = n;
          reach(out, L, goal, pole, leg ? 0.012 + 0.08 * last * smooth(t / 0.1) : 0.012);
          out.q[c] = slerp(q0, K.qm(K.qrv(f(E.r, E.w)), T.q[c]), keep);
          out.q[kid] = qm(out.q[c], kq); out.place(kid);
          if (right) { out.q[B.socket_ball] = qm(out.q[c], bq); out.p[B.socket_ball] = add(out.p[c], K.qrot(out.q[c], bp)); }
        }
      }
      out.curl = [lerp(T.curl[0], X.c0[0], g), lerp(T.curl[1], X.c0[1], g)];
      out.grip = g > 0.5 ? [null, null] : T.grip.slice();
      out.planted = g < 0.2 ? T.planted.slice() : [false, false];
      t += h;
      return out;
    },
    advance(h) { t += h; },
    stop() { X = null; },
  };
  return api;
}
