// The arms of the full stroke, laid on this frame's body.
import { lerp, smooth } from "../../locomotion/math.js";
import { P, solve2, handQ, socketQ } from "../../skeleton.js";
import { add, sub, mul, mad, mix, len, norm, perp, qv, qi } from "../../vec.js";
import { strokeArm, strokeGuide, strokeNose } from "./stroke.js";

// Where both hands bring the ball before they part: up and back toward
// the throwing shoulder, from the middle of the shoulders.
export function gatherAt(sk, deep) {
  const s = sk.shoulder[0] / 0.247;
  return [-0.17 * s, 0.02 * s, 0.29 * s + deep];
}

// Fingers along the forearm, bent back (+) or forward (-) at the wrist.
function hand(S, sh, p, e, n, bend) {
  const sol = solve2(sh, add(sh, p), S.arm.lu, S.arm.ll, e, 0.012, 0.16);
  const fa = norm(sub(sol.end, sol.mid), [0, 1, 0]);
  const palm = norm(perp(n, fa), norm(perp(mul(sol.hinge, -S.sg), fa), [1, 0, 0]));
  const f = norm(mad(mul(fa, Math.cos(bend)), palm, -Math.sin(bend)));
  return handQ(S, f, norm(perp(palm, f), palm));
}

// Keeps a wrist out of the helmet.
function clearHead(sk, g, sh, p, r) {
  const c = add(P(g, 6), sk.head.mid), d = sub(add(sh, p), c), n = len(d);
  return n < r ? sub(mad(c, norm(d, [0, 0, 1]), r), sh) : p;
}

// `aq` turns the throw's frame into rig space, `fq` the chest's.
export function castArms(sk, g, th, aq, fq, L, hold) {
  const S0 = sk.sides[0], S1 = sk.sides[1], u = th.u, R = (v) => qv(aq, v), V = (v) => qv(fq, v);
  const K = strokeArm(th.S, u, th.rc, th.line || 0), sh1 = P(g, S1.arm.a);
  let p1 = R(mul(K.p, L)), e1 = norm(R(K.e)), n1 = R(K.n);
  if (u > 0.05) {
    // The finish comes across in front of his body, however far he turned.
    const x = smooth(0.07, 0.3, u), lo = smooth(0.08, 0.3, u), c = th.S.loft, half = sk.shoulder[0] / L;
    const front = (sk.chest.front - 0.22) / L;
    const fin = [half + lerp(0.26, 0.14, c), lerp(0.3, lerp(-0.84, -0.5, c), lo), lerp(0.84, lerp(0.42, 0.76, c), lo) + front];
    p1 = mix(p1, V(mul(fin, L)), x);
    e1 = norm(mix(e1, norm(V([-0.8, -0.2, 0.5])), x));
    n1 = mix(n1, V([0.3, -0.5, -0.8]), x);
  }
  p1 = clearHead(sk, g, sh1, p1, sk.head.radius + 0.07);
  const G = strokeGuide(u), sh0 = P(g, S0.arm.a);
  // The guide hand reaches out at the target.
  const p0 = mix(V(mul(G.p, L)), R(mul([-0.12, -0.1, 0.84], L)), 0.6 * G.reach * lerp(0.4, 1, smooth(0.4, 0.9, th.S.amp))), e0 = norm(V(G.e));
  const q1 = hand(S1, sh1, p1, e1, n1, K.bend);
  // The ball's nose leads toward the target.
  const inv = qi(q1), nose = qv(inv, R(strokeNose(u))), own = qv(hold.q, [0, 0, 1]);
  const aimN = norm(mix(own, nose, 0.75 * smooth(-0.44, -0.3, u)), own);
  const sq = socketQ(aimN, qv(hold.q, [0, 1, 0]));
  return [{ p: p0, e: e0, q: hand(S0, sh0, p0, e0, V(G.n), 0.1) }, { p: p1, e: e1, q: q1 }, { s: hold.s, q: sq }];
}
