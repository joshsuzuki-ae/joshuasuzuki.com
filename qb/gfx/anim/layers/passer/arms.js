// The arms of the full stroke, laid on this frame's body.
import { lerp, smooth } from "../../locomotion/math.js";
import { P, solve2, handQ, socketQ } from "../../skeleton.js";
import { add, sub, mul, mad, mix, len, norm, perp, qv, qi } from "../../vec.js";
import { strokeArm, strokeGuide, strokeNose, PART } from "./stroke.js";

// Where both hands bring the ball before they part: up and back toward
// the throwing shoulder, from the middle of the shoulders.
export function gatherAt(sk, deep, S = null) {
  const s = sk.shoulder[0] / 0.247, low = S ? Math.max(S.sidearm || 0, (S.low || 0) * 0.6) : 0;
  return [(-0.15 - 0.04 * low) * s, (0.0 - 0.1 * low) * s, 0.27 * s + deep];
}

// Fingers along the forearm, bent back (+) or forward (-) at the wrist.
function hand(S, sh, p, e, n, bend) {
  const sol = solve2(sh, add(sh, p), S.arm.lu, S.arm.ll, e, 0.012, 0.16);
  const fa = norm(sub(sol.end, sol.mid), [0, 1, 0]);
  const palm = norm(perp(n, fa), norm(perp(mul(sol.hinge, S.sg), fa), [1, 0, 0]));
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
  let p1 = R(mul(K.p, L));
  const e1 = norm(R(K.e)), n1 = R(K.n);
  let e1b = e1;
  if (u > 0.08 && !th.S.sidearm) {
    // The finish is carried across in front of his body to the far hip,
    // however far he turned.
    const held = Math.min(1, th.S.loft || 0), x = smooth(lerp(0.08, 0.24, held), lerp(0.28, 0.46, held), u) * (1 - smooth(0.44, 0.78, u));
    if (x > 0) {
      const half = sk.shoulder[0] / L, down = smooth(0.08, 0.36, u);
      const to = V(mul([half + lerp(0.06, -0.04, down), lerp(-0.4, -0.7, down), (sk.chest.front + lerp(0.1, 0.03, down)) / L], L));
      const n = lerp(len(p1), len(to), x), q = mix(p1, to, x);
      p1 = mul(q, n / (len(q) || 1));
      e1b = norm(mix(e1, V([-0.55, -0.5, 0.65]), x));
    }
  }
  if (u > 0.04) {
    // The finish stays in front of his chest.
    const x = smooth(0.04, 0.16, u), c = qv(qi(fq), p1), least = ((sk.chest.front + 0.04) / L) * smooth(0.1, 0.5, c[0] / L) * L;
    if (c[2] < least && c[0] > 0) {
      const q = V([c[0], c[1], lerp(c[2], least, x)]), n = len(p1) / (len(q) || 1);
      p1 = mul(q, n);
    }
  }
  p1 = clearHead(sk, g, sh1, p1, sk.head.radius + 0.07);
  const G = strokeGuide(u, th.S), sh0 = P(g, S0.arm.a);
  // The guide hand points out at the target.
  const p0 = mix(V(mul(G.p, L)), R(mul([-0.2, -0.22, 0.52], L)), 0.3 * G.reach * lerp(0.4, 1, smooth(0.4, 0.9, th.S.amp))), e0 = norm(V(G.e));
  const q1 = hand(S1, sh1, p1, e1b, n1, K.bend);
  // The ball's nose leads toward the target.
  const inv = qi(q1), nose = qv(inv, R(strokeNose(u))), own = qv(hold.q, [0, 0, 1]);
  const aimN = norm(mix(own, nose, 0.75 * smooth(PART - 0.02, PART + 0.12, u)), own);
  const sq = socketQ(aimN, qv(hold.q, [0, 1, 0]));
  return [{ p: p0, e: e0, q: hand(S0, sh0, p0, e0, V(G.n), 0.1) }, { p: p1, e: e1b, q: q1 }, { s: hold.s, q: sq }];
}
