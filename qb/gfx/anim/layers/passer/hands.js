// Carries the quarterback's hands across a change of source. Mixing joint
// turns between two arms that are far apart can flip a hand half way, so
// here each hand travels in a straight line from one to the other, and a
// limiter takes the edge off whatever jump is left.
import { smooth } from "../../locomotion/math.js";
import { P, Q, fkOf, setQ, solve2, setPad, toWorld, toLocal } from "../../skeleton.js";
import { add, sub, mul, mad, mix, len, dist, norm, perp, get3, get4, put3, put4, ID, qm, qv, qa, qs, between, angleAbout, UP, LEFT } from "../../vec.js";

const yawOf = (q) => { const l = qv(q, LEFT); return -Math.atan2(l[2], l[0]); };
const bones = (S) => [S.arm.a, S.arm.b, S.hand, S.fingers, S.pad];

// Both arms of a pose, each against its own shoulder in the chest's
// upright frame, with the ball against the right hand.
export function readArms(sk, pose, fk) {
  const y = yawOf(Q(fk, 4)), inv = qa(UP, -y);
  const arms = sk.sides.map((S) => {
    const sh = P(fk, S.arm.a), p = sub(P(fk, S.hand), sh), n = norm(p, [0, -1, 0]);
    const e = norm(mad(perp(sub(P(fk, S.arm.b), sh), n), qv(Q(fk, 4), [S.sg * 0.5, -0.6, -0.6]), 0.01), [S.sg, 0, 0]);
    return { p: qv(inv, p), e: qv(inv, e), q: qm(inv, Q(fk, S.hand)), curl: get4(pose.q, S.fingers * 4) };
  });
  return { arms, s: get3(pose.s, 0), q: get4(pose.q, 108) };
}

// Lays the mix of two readings over `pose`, whose FK is fresh.
export function mixArms(sk, pose, fk, a, b, w) {
  const yq = qa(UP, yawOf(Q(fk, 4)));
  // At either end the mixed turns are the source's own.
  const k = smooth(0, 0.08, Math.min(w, 1 - w));
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], L = S.arm, A = a.arms[i], B = b.arms[i];
    const sh = P(fk, L.a), p = mix(A.p, B.p, w), n = norm(p, [0, -1, 0]);
    const hint = norm(perp([S.sg * 0.5, -0.7, -0.4], n), [S.sg, 0, 0]);
    // When the two ends are nearly opposite the elbow goes by way of the outside.
    const e = norm(perp(mad(mix(A.e, B.e, w), hint, 0.5 * Math.sin(Math.PI * w)), n), hint);
    const ids = bones(S), keep = k < 1 ? ids.map((j) => get4(pose.q, j * 4)) : null;
    const sol = solve2(sh, add(sh, qv(yq, p)), L.lu, L.ll, qv(yq, e), 0.004, 0.12);
    swing(sk, pose, fk, L, sh, sol);
    setQ(sk, pose, fk, S.hand, qm(yq, qs(A.q, B.q, w)));
    put4(pose.q, S.fingers * 4, qs(A.curl, B.curl, w));
    setPad(sk, pose, fk, i);
    if (keep) ids.forEach((j, x) => put4(pose.q, j * 4, qs(keep[x], get4(pose.q, j * 4), k)));
  }
  put3(pose.s, 0, mix(a.s, b.s, w)); put4(pose.q, 108, qs(a.q, b.q, w));
  fkOf(sk, pose, fk);
}

function swing(sk, pose, fk, L, sh, sol) {
  const M = P(fk, L.b), E = P(fk, L.c);
  setQ(sk, pose, fk, L.a, qm(between(norm(sub(M, sh)), norm(sub(sol.mid, sh))), Q(fk, L.a)));
  setQ(sk, pose, fk, L.b, qm(between(norm(sub(E, M)), norm(sub(sol.end, sol.mid))), Q(fk, L.b)));
}

// ---- A limiter on how sharply either hand or elbow may change its velocity.
// Rig units a second squared: 200 is about 5 cm of change in a 1/60 s step.
const ACC = 200, OPEN = 0.2, SLACK = 0.3, TURN = 13;

export const createCalm = () => ({ seen: 0, live: 0, H: [0, 1].map(() => ({ p: [0, 0, 0], v: [0, 0, 0], t: [0, 0, 0], e: [0, 0, 0] })) });

// One step of a point `p` moving at `v` after target `t`, last seen at `was`.
function follow(p, v, was, t, acc, k, dt) {
  const direct = mul(sub(t, p), 1 / dt);
  if (dist(direct, v) <= acc * dt) return null;
  const tv = mul(sub(t, was), 1 / dt), gap = sub(mad(t, tv, -dt), p), g = len(gap);
  acc *= 1 + 4 * Math.max(0, g / (SLACK * k) - 1);
  // A target that itself jumped is not followed at its speed.
  const sp = len(tv), most = 9 * k, lead = sp > most ? mul(tv, most / sp) : tv;
  const close = g > 1e-6 ? Math.min(g / dt, Math.sqrt(1.2 * acc * g), g * 28) : 0;
  const dv = sub(mad(lead, gap, g > 1e-6 ? close / g : 0), v), dl = len(dv);
  return mad(p, mad(v, dv, dl > acc * dt ? (acc * dt) / dl : 1), dt);
}

// `on`: whether to act this frame. Hands are followed against the chest,
// so the body's own travel costs nothing.
export function calmHands(K, m, on, dt) {
  const { sk, pose, fk, frame: f } = m;
  if (m.cut || dt > 0.08) K.seen = K.live = 0;
  if (!(dt > 0)) { if (!K.seen) track(K, m); return; }
  if (on) K.live = OPEN; else K.live = Math.max(0, K.live - dt);
  if (!K.seen || K.live <= 0) { track(K, m, K.seen ? dt : 0); return; }
  const c = toWorld(f, mix(P(fk, 8), P(fk, 18), 0.5)), open = 1 - K.live / OPEN, wide = f.k * (1 + 8 * open * open);
  let moved = false;
  for (let i = 0; i < 2; i++) {
    const S = sk.sides[i], L = S.arm, H = K.H[i];
    const sh = P(fk, L.a), M = P(fk, L.b), E = P(fk, L.c), w0 = toWorld(f, sh);
    const t = sub(toWorld(f, E), c), et = sub(toWorld(f, M), w0);
    const np = follow(H.p, H.v, H.t, t, ACC * wide, f.k, dt);
    const T = np ? toLocal(f, add(c, np)) : E, n = norm(sub(T, sh), [0, -1, 0]);
    const hint = norm(perp(qv(Q(fk, 4), [S.sg * 0.5, -0.6, -0.6]), n), [S.sg, 0, 0]);
    const was = norm(perp(sub(toLocal(f, add(w0, H.e)), sh), n), hint);
    const own = norm(perp(mad(sub(M, sh), was, 0.03), n), was);
    const ang = angleAbout(was, own, n), most = TURN * (1 + 6 * open * open) * dt;
    let p = t, e = et;
    if (np || Math.abs(ang) > most) {
      const pole = qv(qa(n, Math.max(-most, Math.min(most, ang))), was);
      const sol = solve2(sh, T, L.lu, L.ll, pole, 0.004, Math.min(0.12, dist(sh, E)));
      const hq = Q(fk, S.hand), turn = between(norm(sub(E, M)), norm(sub(sol.end, sol.mid)));
      swing(sk, pose, fk, L, sh, sol);
      setQ(sk, pose, fk, S.hand, qm(qs(ID, turn, 0.5), hq));
      p = sub(toWorld(f, sol.end), c); e = sub(toWorld(f, sol.mid), w0);
      moved = true;
    }
    H.v = mul(sub(p, H.p), 1 / dt); H.p = p; H.t = t;
    H.e = e;
  }
  if (moved) fkOf(sk, pose, fk);
}
function track(K, m, dt = 0) {
  const { fk, frame: f } = m, c = toWorld(f, mix(P(fk, 8), P(fk, 18), 0.5));
  for (let i = 0; i < 2; i++) {
    const L = m.sk.sides[i].arm, H = K.H[i], t = sub(toWorld(f, P(fk, L.c)), c), e = sub(toWorld(f, P(fk, L.b)), toWorld(f, P(fk, L.a)));
    H.v = dt > 0 ? mul(sub(t, H.p), 1 / dt) : [0, 0, 0];
    H.p = H.t = t; H.e = e;
  }
  K.seen = 1;
}
