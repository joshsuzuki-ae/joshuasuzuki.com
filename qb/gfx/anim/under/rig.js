// Lays out the ball and both hands for the under-center snap, reads the
// same off a posed body, blends the two and fits a body under them.
// Everything is in view space: rig units from the camera, +X left, +Y up,
// +Z the way the camera faces over the ground.
import { B, NB, P, Q, setQ, setArm, handQ, socketQ, fkOf, newPose, makeFK, copy, blend, toWorld, dirWorld, toLocal } from "../skeleton.js";
import { add, sub, mul, mad, mix, dot, cross, len, norm, perp, put3, put4, get3, qi, qm, qv, qa, qs, between, within, angleAbout, UP, LEFT, FWD } from "../vec.js";
import { clamp, lerp, smooth } from "../locomotion/math.js";
import { setSocket } from "../grip.js";

const GIRTH = 0.305;
const girthAt = (x) => GIRTH * Math.pow(Math.max(0, 1 - Math.pow(Math.min(1, Math.abs(x) * 2), 1.95)), 0.72);
const extent = (nose, u, size) => { const c = dot(nose, u), a = 0.5 * size * c; return Math.sqrt(a * a + (GIRTH * size) ** 2 * Math.max(0, 1 - c * c)); };
const square = (n, v) => { const p = perp(v, n); return dot(p, p) > 1e-8 ? norm(p) : norm(cross(n, Math.abs(n[1]) < 0.9 ? UP : FWD)); };
const swing = (a, b, t) => (t <= 0 ? a : t >= 1 ? b : norm(qv(qs([0, 0, 0, 1], between(a, b), t), a), a));
const soft = (x, r) => (x >= r ? x : x <= -r ? 0 : ((x + r) * (x + r)) / (4 * r));

export function fitOf(sk) {
  const S = sk.sides[1], L = S.arm.lu + S.arm.ll, w = (i) => get3(sk.rig.world, i * 3);
  const mid = mix(w(B.upperarm_l), w(B.upperarm_r), 0.5), neck = w(B.neck_01), eye = add(w(B.head), sk.head.eye);
  const drop = Math.max(eye[1] - mid[1], neck[1] - mid[1] + 0.2 * L) + 0.13 * L;
  return { sk, L, lu: S.arm.lu, ll: S.arm.ll, mid, half: Math.abs(w(B.upperarm_l)[0] - mid[0]), palm: S.palmLen, home: [0, -drop, -0.12 * L], pad: 0.24 * L };
}

// A hold: { c, nose, lace, hands: [{ at, q, pole, curl }], mid, chest }.
// `at` is the middle of the palm from `c`, `q` the hand bone's turn,
// `mid` the point between the shoulders and `chest` how the trunk turns.
const palmOf = (f, i, wrist, q) => mad(wrist, qv(q, f.sk.sides[i].fwd), f.palm);
const wristOf = (f, i, palm, q) => mad(palm, qv(q, f.sk.sides[i].fwd), -f.palm);

// The hold of an authored key with the ball at `c`. `turn` carries the
// key's directions into view space; `open` parts the hands.
export function keyHold(f, k, c, size, turn, open = 0) {
  const D = (v) => qv(turn, v);
  const nose = D(k.nose), lace = square(nose, D(k.lace));
  const hands = [k.l, k.r].map((g, i) => {
    const o = norm(mad(D(g.out), nose, -dot(D(g.out), nose) * 0.8), square(nose, LEFT));
    const d = square(o, D(g.along));
    const r = Math.max(girthAt(g.slide) * size, extent(nose, o, size) * 0.85);
    const deep = r * 0.95 + 0.22 * f.palm + open * f.L * (i ? 0.07 : 0.13);
    let at = mad(mad(mul(nose, g.slide * size), o, deep), d, (1 - g.back) * f.palm);
    let dir = d;
    if (open > 0) {
      // A wedge: heels together, fingers spread apart toward the ball.
      dir = norm(mad(d, o, (i ? 0.35 : 0.6) * open));
      at = mad(at, o, 0.3 * f.palm * open);
    }
    return { at, q: handQ(f.sk.sides[i], dir, mul(o, -1)), hang: D(k.hang[i]), pole: null, curl: lerp(k.curl[i], -0.35, open) };
  });
  return { c, nose, lace, hands, mid: null, chest: qm(qa(UP, k.twist), qa(LEFT, k.lean)) };
}

// How far round its axis the laces go from a to b.
export function rollOf(a, b) {
  return angleAbout(square(b.nose, qv(between(a.nose, b.nose), a.lace)), b.lace, b.nose);
}
export const flip = (h) => ({ ...h, nose: mul(h.nose, -1) });

// Between two holds. `t` moves the ball and the shoulders, `g` the grip.
export function mixHold(f, a, b, t, g = t, roll = null, size = 0.18) {
  const nose = swing(a.nose, b.nose, g);
  const l1 = square(nose, qv(between(b.nose, nose), b.lace));
  const r = roll === null ? rollOf(a, b) : roll;
  const lace = square(nose, qv(qa(nose, -r * (1 - g)), l1));
  const hands = [0, 1].map((i) => {
    const A = a.hands[i], C = b.hands[i], ra = len(A.at), rc = len(C.at);
    let at = mix(A.at, C.at, g);
    // Round the ball rather than through it.
    const near = 1 - smooth(0.9 * size, 1.6 * size, Math.max(ra, rc));
    if (near > 0 && ra > 1e-4 && rc > 1e-4) at = mix(at, mul(swing(mul(A.at, 1 / ra), mul(C.at, 1 / rc), g), lerp(ra, rc, g)), near);
    return {
      at, q: qs(A.q, C.q, g), curl: lerp(A.curl, C.curl, g),
      hang: A.hang && C.hang ? norm(mix(A.hang, C.hang, g), A.hang) : null,
      pole: A.pole && C.pole ? norm(mix(A.pole, C.pole, g), C.pole) : null,
    };
  });
  return { c: mix(a.c, b.c, t), nose, lace, hands, mid: a.mid && b.mid ? mix(a.mid, b.mid, t) : null, chest: qs(a.chest, b.chest, t) };
}

const shoulders = (f, mid, chest) => { const s = qv(chest, [f.half, 0, 0]); return [add(mid, s), sub(mid, s)]; };
// Keeps both shoulders and the collar under the picture's lower edge.
function under(f, mid, chest, floor, k = 1) {
  const [a, b] = shoulders(f, mid, chest);
  const over = Math.max(dot(a, floor), dot(b, floor), dot(mad(mid, UP, 0.15 * f.L), floor)) + f.pad;
  return mad(mid, floor, -soft(over, 0.06 * f.L) * k);
}
function reachFor(f, mid, chest, wrists, most, pull = [1, 1]) {
  const sh = shoulders(f, mid, chest);
  let give = [0, 0, 0];
  for (let pass = 0; pass < 4; pass++) for (const i of [0, 1]) {
    if (pull[i] <= 0) continue;
    const d = sub(wrists[i], add(sh[i], give)), n = len(d);
    if (n > most) give = mad(give, d, ((n - most) / n) * pull[i]);
  }
  return add(mid, give);
}

// Seats the body under an authored hold: each forearm comes up along its
// `hang`, the shoulders go where that needs them and stay out of sight.
export function seat(f, h, floor) {
  const W = h.hands.map((H, i) => wristOf(f, i, add(h.c, H.at), H.q));
  const E = h.hands.map((H, i) => mad(W[i], H.hang, f.ll));
  const home = shoulders(f, h.home || f.home, h.chest), back = [0, -floor[2], floor[1]];
  const S = E.map((e, i) => {
    let u = norm(add(norm(sub(home[i], e), back), mul(floor, -0.5)), mul(floor, -1));
    u = norm(mad(u, floor, -soft(dot(u, floor) + 0.35, 0.3)), u);
    return mad(e, u, f.lu * 0.97);
  });
  const off = shoulders(f, [0, 0, 0], h.chest);
  let mid = mix(sub(S[0], off[0]), sub(S[1], off[1]), 0.5);
  mid = under(f, reachFor(f, mid, h.chest, W, f.L * 0.93), h.chest, floor);
  // What is still out of reach draws the ball in.
  const sh = shoulders(f, mid, h.chest);
  let c = h.c;
  for (let pass = 0; pass < 2; pass++) for (const i of [0, 1]) {
    const d = sub(add(W[i], sub(c, h.c)), sh[i]), n = len(d), over = n - f.L * 0.96;
    if (over > 0) c = mad(c, d, -over / n);
  }
  const moved = sub(c, h.c);
  const hands = h.hands.map((H, i) => {
    const w = add(W[i], moved), e = mad(w, H.hang, f.ll), ax = norm(sub(w, sh[i]));
    return { ...H, pole: square(ax, sub(e, sh[i])) };
  });
  return { ...h, c, mid, hands };
}

// Between view space and a body's rig space.
export function spaceOf(frame, eye, yaw) {
  const O = toLocal(frame, eye), Y = qa(UP, yaw - frame.face), I = qi(Y);
  return { O, Y, I, to: (v) => qv(I, sub(v, O)), from: (v) => add(O, qv(Y, v)) };
}

const curlOf = (S, pose) => { const o = S.fingers * 4, q = pose.q; return 2 * Math.asin(clamp((q[o] * S.curl[0] + q[o + 1] * S.curl[1] + q[o + 2] * S.curl[2]) * (q[o + 3] < 0 ? -1 : 1), -1, 1)); };

// The hold a posed body is in.
export function readHold(f, man, X) {
  const { fk, pose } = man, D = (v) => qv(X.I, v);
  const sq = Q(fk, B.socket_ball), c = X.to(P(fk, B.socket_ball));
  const nose = norm(D(qv(sq, FWD))), lace = square(nose, D(qv(sq, [0, -1, 0])));
  const hands = f.sk.sides.map((S, i) => {
    const s = X.to(P(fk, S.arm.a)), e = X.to(P(fk, S.arm.b)), w = X.to(P(fk, S.hand)), q = qm(X.I, Q(fk, S.hand));
    return { at: sub(palmOf(f, i, w, q), c), q, pole: square(norm(sub(w, s)), sub(e, s)), curl: curlOf(S, pose), hang: null };
  });
  const mid = mix(X.to(P(fk, B.upperarm_l)), X.to(P(fk, B.upperarm_r)), 0.5);
  return { c, nose, lace, hands, mid, chest: qm(X.I, Q(fk, B.spine_03)) };
}

export const createBody = (sk) => ({ sk, pose: newPose(sk), fk: makeFK(), c: [0, 0, 0], q: [0, 0, 0, 1] });

// Poses body R in hold `h`. `src` is the posed body underneath, or null.
// `keep` (0..1) leaves the trunk and wrists as `src` has them; `exact`
// (0..1) fades every joint over to `src`.
export function pose(f, R, h, X, floor, { src = null, keep = 0, exact = 0, free = 0, size = 0.18 } = {}) {
  const { sk, pose: p, fk } = R;
  if (src) copy(p, src.pose);
  else { for (let i = 0; i < NB; i++) put4(p.q, i * 4, [0, 0, 0, 1]); put3(p.p, 0, [0, 0, 0]); }
  fkOf(sk, p, fk);
  const chest = qm(X.Y, h.chest);
  setQ(sk, p, fk, 1, src ? qm(qm(chest, qi(Q(fk, B.spine_03))), Q(fk, 1)) : chest);
  fkOf(sk, p, fk);
  const now = [X.to(P(fk, B.upperarm_l)), X.to(P(fk, B.upperarm_r))], m0 = mix(now[0], now[1], 0.5);
  const W = h.hands.map((H, i) => wristOf(f, i, add(h.c, H.at), H.q));
  let mid = h.mid;
  if (free > 0) {
    // A blended hold may ask more of an arm than either end did.
    const pull = h.hands.map((H) => 1 - smooth(1.0 * size, 1.6 * size, len(H.at)));
    const sh = now.map((s) => sub(s, m0));
    let give = [0, 0, 0];
    for (let pass = 0; pass < 3; pass++) for (const i of [0, 1]) {
      const d = sub(W[i], add(add(mid, sh[i]), give)), n = len(d), most = f.L * 0.95;
      if (n > most) give = mad(give, d, ((n - most) / n) * pull[i]);
    }
    mid = mix(mid, under(f, add(mid, give), h.chest, floor), free);
  }
  put3(p.p, 0, add(get3(p.p, 0), qv(X.Y, sub(mid, m0))));
  fkOf(sk, p, fk);
  let moved = null;
  for (const i of [1, 0]) {
    const S = sk.sides[i], H = h.hands[i], T = X.from(W[i]);
    let hq = qm(X.Y, H.q);
    const sol = setArm(sk, p, fk, i, T, qv(X.Y, H.pole), { hand: hq, curl: H.curl, soft: 0.012 * (1 - keep), twist: 0.6 });
    if (keep < 1) {
      const fa = norm(sub(sol.end, sol.mid)), fwd = qv(hq, S.fwd), bent = within(fa, fwd, lerp(1.3, Math.PI, keep));
      if (bent !== fwd) { hq = qm(between(fwd, bent), hq); setQ(sk, p, fk, S.hand, hq); }
    }
    if (i === 1) moved = sub(sol.end, T);
  }
  let c = add(X.from(h.c), mul(moved, 1 - keep));
  const q = socketQ(qv(X.Y, h.nose), mul(qv(X.Y, h.lace), -1));
  if (src && exact > 0) {
    blend(p, p, src.pose, exact);
    c = mix(c, P(src.fk, B.socket_ball), exact);
  }
  fkOf(sk, p, fk);
  R.c = c; R.q = q;
  setSocket(sk, p, fk, c, q, 1);
  return R;
}

// What the ball's motion reads off a posed body.
export function reportOf(R, frame, size, base = {}) {
  const { sk, fk } = R, sq = Q(fk, B.socket_ball);
  const hands = sk.sides.map((S) => toWorld(frame, mad(P(fk, S.hand), qv(Q(fk, S.hand), S.fwd), S.palmLen)));
  return { ...base, hands, ball: toWorld(frame, P(fk, B.socket_ball)), ballPose: { nose: dirWorld(frame, qv(sq, FWD)), lace: dirWorld(frame, qv(sq, [0, -1, 0])) }, ballSize: size, kind: base.kind || "pocket" };
}
