// Posing a ball carrier: the ball high and tight on the right ribs, the
// trunk answering a tackler, and the free arm on the ball or out at him.
import { P, Q, at, setQ, place, fkOf, setArm, handQ, socketQ } from "../../skeleton.js";
import { add, sub, mul, mad, mix, dot, len, norm, perp, get3, get4, put3, put4, qi, qm, qv, qa, qs, ID, UP, LEFT, FWD } from "../../vec.js";
import { clamp, lerp, qnlerp } from "../../locomotion/math.js";
import { ARM, chestYaw, layClav, fitOf, handOn, layArm, stash } from "../catch/body.js";

const kept = new Float32Array(24);
const level = (fk) => qa(UP, chestYaw(fk));

// Bends the trunk over the hips. twist turns the chest left, pitch bows
// it forward, roll drops the left shoulder. The head keeps some of its
// own line.
export function bendTrunk(sk, pose, fk, twist, pitch, roll) {
  if (Math.abs(twist) + Math.abs(pitch) + Math.abs(roll) < 2e-3) return;
  const lv = level(fk), inv = qi(lv);
  const d = qm(lv, qm(qm(qa(UP, twist), qm(qa(LEFT, pitch), qa(FWD, -roll))), inv));
  const h = qm(lv, qm(qm(qa(UP, twist * 0.35), qm(qa(LEFT, pitch * 0.45), qa(FWD, -roll * 0.4))), inv));
  const q = [Q(fk, 2), Q(fk, 3), Q(fk, 4), Q(fk, 5), Q(fk, 6)];
  setQ(sk, pose, fk, 2, qm(qs(ID, d, 0.3), q[0]));
  setQ(sk, pose, fk, 3, qm(qs(ID, d, 0.65), q[1]));
  setQ(sk, pose, fk, 4, qm(d, q[2]));
  setQ(sk, pose, fk, 5, qm(qs(d, h, 0.5), q[3]));
  setQ(sk, pose, fk, 6, qm(h, q[4]));
  fkOf(sk, pose, fk);
}

// Where the ball rides, in the chest's frame from spine_03. `round` is
// how far round the ribs from straight ahead, in radians.
export function seat(sk, size, round, up) {
  const C = sk.chest, r = size * 0.27, mid = (C.front - C.back) / 2, deep = (C.front + C.back) / 2;
  return [-(C.half + r) * Math.sin(round), up, mid + (deep + r) * Math.cos(round)];
}

// How far into the stride he is: 1 with the right knee driven up.
export function strideOf(sk, fk) {
  const inv = qi(level(fk)), g = fk.gp, L = sk.sides[0].leg.lu;
  const d = qv(inv, [g[69] - g[39], g[70] - g[40], g[71] - g[41]]);
  return clamp((d[2] + 0.5 * d[1]) / (L * 1.3), -1, 1);
}

// Lays the right arm and the ball into the carry, `w` of the way from
// where the hold beneath left them. Returns { c, ax, fq }.
export function tuck(sk, pose, fk, size, w, cover, ride) {
  const S = sk.sides[1], cq = Q(fk, 4), fq = qs(level(fk), cq, 0.85), V = (v) => norm(qv(fq, v));
  const shY = sk.shoulder[1] - sk.chestAt[1], A = S.arm.lu + S.arm.ll;
  // Nose up and ahead, the tail in the crook of the elbow.
  const ax = V([lerp(0.16, 0.3, cover), lerp(0.78, 0.8, cover) + 0.06 * ride, 0.6]);
  let c = at(fk, 4, seat(sk, size, lerp(0.92, 0.55, cover), shY - lerp(0.19, 0.22, cover) * A + 0.02 * A * ride));
  // The hand cups the front point from outside and below.
  const fit = fitOf(size);
  let out = V([-0.7, -0.5, 0.55]);
  out = norm(mad(out, ax, -dot(out, ax)));
  const along = norm(mad(ax, V([0.5, 0.3, 0.2]), 0.6));
  const grip = mad(c, ax, 0.12 * fit);
  let h = handOn(sk, 1, grip, out, along, size);
  // Keep the wrist where the arm folds comfortably.
  const sh = P(fk, S.arm.a), d = sub(h.wrist, sh), n = len(d), want = clamp(n, 0.42 * A, 0.9 * A);
  if (want !== n) {
    const fix = mul(d, (want - n) / n);
    c = add(c, fix); h = { ...h, wrist: add(h.wrist, fix) };
  }
  const pole = V([-0.12, -1, -0.55]);
  const s0 = get3(pose.s, 0), q0 = get4(pose.q, 108);
  if (w < 1) stash(pose, 1, kept);
  setArm(sk, pose, fk, 1, h.wrist, pole, { hand: h.q, curl: -0.02, soft: 0.012 });
  const inv = qi(h.q), s1 = qv(inv, sub(c, P(fk, S.hand))), q1 = qm(inv, socketQ(ax, mul(V([-0.6, 0.6, -0.3]), -1)));
  if (w < 1) {
    const L = ARM[1];
    for (let j = 1; j < 6; j++) qnlerp(pose.q, L[j] * 4, kept, j * 4, pose.q, L[j] * 4, w);
  }
  put3(pose.s, 0, w < 1 ? mix(s0, s1, w) : s1);
  put4(pose.q, 108, w < 1 ? qs(q0, q1, w) : q1);
  for (let j = 1; j < 6; j++) place(sk, pose, fk, ARM[1][j]);
  fkOf(sk, pose, fk);
  return { c: P(fk, 27), ax, fq };
}

// The free arm: across over the ball (`cover`) or shot out at a tackler
// (`stiff`). `dir` is the way to him in rig space, `far` how far off he is.
// `spot`, when given, is where on him the palm lands.
export function freeArm(sk, pose, fk, size, b, cover, stiff, dir, far, mem, spot = null, jab = false) {
  const w = Math.min(1, cover + stiff);
  if (w <= 1e-3) return;
  const k = stiff / (cover + stiff);
  if (spot && k > 0) {
    // The shoulder drives out along the push.
    const g = fk.gp, c = chestYaw(fk), rel = Math.atan2(spot[0] - g[24], spot[2] - g[26]) - c;
    layClav(sk, pose, fk, 0, lerp(0.2, 0.3 * Math.cos(rel), k) * w, lerp(0, 0.1, k) * w);
  } else layClav(sk, pose, fk, 0, 0.2 * w, 0.06 * stiff);
  const S = sk.sides[0], A = S.arm.lu + S.arm.ll, sh = P(fk, S.arm.a), V = (v) => norm(qv(b.fq, v));
  let wrist, q, pole, via;
  if (k < 1) {
    let out = V([0.55, 0.35, 0.8]);
    out = norm(mad(out, b.ax, -dot(out, b.ax)));
    const h = handOn(sk, 0, mad(b.c, b.ax, 0.02 * size), out, V([-1, 0.25, 0.2]), size);
    wrist = h.wrist; q = h.q; pole = V([0.6, -0.8, 0.1]);
    via = mad(sh, V([-0.1, -0.45, 1]), 0.55 * A);
  }
  if (k > 0) {
    let to;
    if (spot) {
      const d = sub(spot, sh), n = len(d) || 1, c = chestYaw(fk), off = Math.atan2(d[0], d[2]) - c;
      let o2 = Math.atan2(Math.sin(off), Math.cos(off));
      if (jab && o2 < -2) o2 += 2 * Math.PI;
      const rel = clamp(o2, -0.5, jab ? 2.3 : 2.1) + c;
      const up = clamp(d[1] / n, jab ? -0.72 : -0.62, jab ? 0.4 : 0.3), flat = Math.sqrt(1 - up * up);
      dir = [Math.sin(rel) * flat, up, Math.cos(rel) * flat];
      // Out of reach the arm is nearly straight, waiting for him.
      to = mad(mad(sh, dir, clamp(n - 0.3 * S.palmLen, 0.6 * A, (jab ? 0.99 : 0.97) * A)), UP, -0.3 * S.palmLen);
    } else to = mad(sh, dir, clamp(far - 0.4 * A, 0.86 * A, 0.96 * A));
    // Heel of the hand first, fingers up.
    const fwd = norm(mad(dir, UP, 1.4)), q2 = handQ(S, fwd, norm(perp(dir, fwd), dir));
    const p2 = jab ? norm([0.5 * dir[2], -1, -0.5 * dir[0]]) : norm(add(qv(level(fk), [0.45, -1, -0.3]), mul(dir, -0.2))), v2 = mad(sh, norm(add(dir, [0, -0.6, 0])), 0.55 * A);
    if (k < 1) { wrist = mix(wrist, to, k); q = qs(q, q2, k); pole = norm(mix(pole, p2, k)); via = mix(via, v2, k); }
    else { wrist = to; q = q2; pole = p2; via = v2; }
  }
  // Half way between the hand's own path and a fixed one in front.
  via = mix(mix(P(fk, S.hand), wrist, 0.5), via, 0.6);
  layArm(sk, pose, fk, 0, wrist, q, pole, lerp(-0.04, -0.1, k), w, via, mem);
}

// The free arm thrown out for balance through a move, or reaching to
// brush off a beaten tackler. `at` is the way to him in rig space.
export function balanceArm(sk, pose, fk, w, brush, at, mem) {
  if (w <= 1e-3) return;
  const S = sk.sides[0], A = S.arm.lu + S.arm.ll, sh = P(fk, S.arm.a), lv = level(fk), V = (v) => norm(qv(lv, v));
  let dir = V([0.7, -0.55, 0.45]);
  let reach = 0.78 * A, fwd = V([0.35, -0.3, 1]), palm = V([-0.6, -0.8, 0]);
  if (brush > 1e-3) {
    const c = chestYaw(fk), a = c + clamp(Math.atan2(Math.sin(at - c), Math.cos(at - c)), 0.2, 1.9);
    const to = norm([Math.sin(a), -0.2, Math.cos(a)]);
    dir = norm(mix(dir, to, brush)); reach = lerp(reach, 0.9 * A, brush);
    fwd = norm(mix(fwd, norm(mad(to, UP, 1.2)), brush)); palm = norm(mix(palm, to, brush));
  }
  const q = handQ(S, fwd, norm(perp(palm, fwd), [0, -1, 0]));
  layArm(sk, pose, fk, 0, mad(sh, dir, reach), q, V([0.5, -0.8, -0.6]), lerp(0.1, -0.05, brush), w, null, mem);
}
