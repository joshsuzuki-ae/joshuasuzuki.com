// Holds down sudden changes in how a trunk moves and turns while a body is
// handed back to its own pose, which may itself jump. Whatever is held
// back is made up over the next few steps.
import { B, NB } from "./rig.js";
import { add, sub, mul, mix, len, clampLen, qm, qi, qrot, qrv, rv } from "./math.js";

const chestOf = (P) => mix(P.p[8], P.p[18], 0.5);

// One step of a follower whose change of speed is capped at `a`.
// `e` is how far behind the target it was, `tv` the target's own step.
function follow(e, v, tv, a, most) {
  const d = add(e, tv);
  if (len(e) < 1e-5 && len(sub(d, v)) <= a) return d;
  // Close the gap no faster than it can still stop from.
  const g = len(e), close = g > 1e-9 ? mul(e, Math.min(g * 0.3, Math.sqrt(1.2 * a * g)) / g) : e;
  // Falling well behind loosens the hold gradually.
  const far = most > 1e-6 ? Math.min(1, Math.max(0, (g / most - 0.5) / 0.7)) : 1;
  return add(v, clampLen(sub(add(tv, close), v), a * (1 + 8 * far * far)));
}

export function createSteady({ acc = 0.03, spin = 0.06, most = 0.3, turn = 0.6 } = {}) {
  let c = null, v = null, tc = null, q = null, w = null, tq = null;
  const api = {
    // How far the last apply() moved the chest, or null.
    off: null,
    // `P` is what is shown now and `was` what was shown a step before.
    start(P, was) {
      c = tc = chestOf(P); q = tq = P.q[4].slice();
      v = was ? sub(c, chestOf(was)) : [0, 0, 0];
      w = was ? rv(qm(q, qi(was.q[4]))) : [0, 0, 0];
    },
    // `slack` 0..1 loosens the hold until nothing is held back.
    apply(P, slack = 0) {
      api.off = null;
      if (!c) return P;
      const T = chestOf(P), Q = P.q[4], k = P.k, loose = 1 + 30 * slack * slack, keep = 1 - slack;
      const step = follow(sub(tc, c), v, sub(T, tc), acc * k * loose, most * k * keep);
      const nc = add(c, step);
      const rot = follow(rv(qm(tq, qi(q))), w, rv(qm(Q, qi(tq))), spin * loose, turn * keep);
      const nq = qm(qrv(rot), q);
      v = step; w = rot; c = nc; q = nq; tc = T; tq = Q.slice();
      const R = qm(nq, qi(Q)), off = sub(nc, T);
      if (len(off) < 1e-5 && Math.abs(R[3]) > 1 - 1e-9) return P;
      // Turn the whole trunk about the chest and move it there.
      const sock = qrot(qi(P.q[B.hand_r]), sub(P.p[B.socket_ball], P.p[B.hand_r]));
      P.p[1] = add(nc, qrot(R, sub(P.p[1], T)));
      for (let i = 1; i < NB; i++) {
        P.q[i] = qm(R, P.q[i]);
        if (i === B.socket_ball) P.p[i] = add(P.p[B.hand_r], qrot(P.q[B.hand_r], sock));
        else if (i > 1) P.place(i);
      }
      api.off = off;
      return P;
    },
  };
  return api;
}
