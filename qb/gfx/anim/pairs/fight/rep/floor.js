// Keeps the feet of a man blending in or out of a block above the turf.
// Turning the joints partway from one pose to another can carry a foot
// under the ground that both poses stand on. Live handovers guard against
// that (inertia.js); a replayed blend is put right here.
import { SIDES } from "../../rig.js";
import { sub, mul, madd, cross, len, norm, reject, lerp, qm, qrot, qbetween, ramp } from "../../math.js";

const TOE = 0.02, HEEL = 0.075, DOWN = [0, 0, -1], LEFT = [1, 0, 0];

// `P` is the blend `w` of the way from `a` to `b`. Changes `P` in place.
export function floorFeet(P, a, b, w, role) {
  if (role !== "blocker" && role !== "rusher") return P;
  const k = P.k;
  for (let i = 0; i < 2; i++) {
    const S = SIDES[i], L = S.leg, ankle = P.p[L.c];
    // Never higher than the two poses ask for, so that the ends of the blend stay as they are.
    const lo = (j, g) => Math.min(g * k, lerp(a.p[j][2], b.p[j][2], w));
    const up = Math.max(lo(S.ball, TOE) - P.p[S.ball][2], lo(L.c, HEEL) - ankle[2]);
    if (up <= 1e-4) continue;
    const hip = P.p[L.a], U = sub(P.p[L.b], hip), V = sub(ankle, P.p[L.b]), A = len(U), C = len(V);
    const d = [ankle[0] - hip[0], ankle[1] - hip[1], ankle[2] + up - hip[2]], n = norm(d, DOWN);
    // The knee keeps bending the way it does; a straight leg bends forward.
    const bend = reject(U, n), fwd = cross(n, norm(reject(qrot(P.q[L.a], LEFT), n), LEFT));
    const pv = norm(reject(madd(mul(fwd, 0.1 * k * (1 - ramp(len(bend) / k, 0.04, 0.2))), bend, 1), n), fwd);
    const r = Math.min(A + C - 1e-5, Math.max(Math.abs(A - C) + 0.1 * k, len(d)));
    const x = (A * A - C * C + r * r) / (2 * r), h = Math.sqrt(Math.max(0, A * A - x * x));
    const U2 = madd(mul(n, x), pv, h), V2 = sub(mul(n, r), U2);
    // Swung, not rebuilt, so that a small lift changes little.
    P.q[L.a] = qm(qbetween(norm(U, DOWN), norm(U2, DOWN)), P.q[L.a]);
    P.q[L.b] = qm(qbetween(norm(V, DOWN), norm(V2, DOWN)), P.q[L.b]);
    P.place(L.b); P.place(L.c); P.place(S.ball);
  }
  return P;
}
