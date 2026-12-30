// Turns a handful of controls into a full pose on the rig.
//
// fig = {
//   pos, hip, chest, head          pelvis position and three world frames
//   feet: [{ at, yaw?, q?, pitch, pole }]   ankle targets
//   hands: [{ at, f, n, pole, q?, wrist }]  palm targets (wrist if wrist: true)
//   reach: [l, r] clavicle follow, curl: [l, r], shrug
// }
import { B, SIDES, BONES, solveLimb, handFrame, finish, upright, uprightTo, leftOf, upOf, fwdOf } from "./rig.js";
import { add, sub, mul, madd, dot, cross, len, norm, clamp, qm, qi, qa, qrot, qrv, rv, slerp, reject, clampLen, frameYX } from "./math.js";
import { v3, v4, X1, Y1, Z1, QI, addTo, subTo, mulTo, maddTo, crossTo, normTo, rejectTo, clampLenTo, qiTo, qmTo, qrelTo, qrel, qaTo, qrotTo, qrvTo, rvTo, frameYXTo } from "./scratch.js";

const t1 = v3(), t2 = v3(), t3 = v3(), t4 = v3(), t5 = v3(), q1 = v4(), q2 = v4(), q3 = v4();

export const ANKLE = 0.105;

export function setTrunk(P, f) {
  P.p[1] = f.pos.slice(); P.q[1] = f.hip;
  P.yaw = f.yaw ?? P.yaw;
  P.root = f.root ? f.root.slice() : [f.pos[0], f.pos[1], 0];
  P.p[0] = P.root.slice(); P.q[0] = upright(P.yaw);
  P.q[2] = slerp(f.hip, f.chest, 0.35); P.place(2);
  P.q[3] = slerp(f.hip, f.chest, 0.7); P.place(3);
  P.q[4] = f.chest; P.place(4);
  const head = f.head || f.chest;
  P.q[5] = slerp(f.chest, head, 0.45); P.place(5);
  P.q[6] = head; P.place(6);
  for (const S of SIDES) {
    P.place(S.clav);
    const h = f.hands && f.hands[S.i];
    const local = qaTo(q1, Z1, (S.sg * (f.shrug || 0)));
    if (h && (f.reach ?? 0.5) > 0) {
      const d = normTo(t1, qrotTo(t1, qiTo(q2, f.chest), subTo(t1, h.at, P.atTo(t2, S.clav, BONES[S.arm.a].at))));
      // Protract toward the target, limited.
      const fwd = clamp(d[2], -0.3, 1) * 0.16, up = clamp(d[1] + 0.2, -0.4, 1) * 0.22, k = f.reach ?? 0.5;
      qmTo(local, local, qmTo(q2, qaTo(q2, Y1, -S.sg * fwd * k * 2), qaTo(q3, Z1, S.sg * up * k * 2)));
    }
    P.q[S.clav] = qm(f.chest, local);
    P.place(S.arm.a);
    P.place(S.leg.a);
  }
}

// setTrunk() again on a pose it has just set, where only `f.pos` has changed.
export function moveTrunk(P, f) {
  P.p[1] = f.pos.slice();
  P.root = f.root ? f.root.slice() : [f.pos[0], f.pos[1], 0];
  P.p[0] = P.root.slice();
  for (let i = 2; i <= 6; i++) P.place(i);
  for (const S of SIDES) {
    P.place(S.clav);
    const h = f.hands && f.hands[S.i];
    if (h && (f.reach ?? 0.5) > 0) {
      const d = normTo(t1, qrotTo(t1, qiTo(q2, f.chest), subTo(t1, h.at, P.atTo(t2, S.clav, BONES[S.arm.a].at))));
      const fwd = clamp(d[2], -0.3, 1) * 0.16, up = clamp(d[1] + 0.2, -0.4, 1) * 0.22, k = f.reach ?? 0.5;
      P.q[S.clav] = qm(f.chest, qmTo(q1, qaTo(q1, Z1, (S.sg * (f.shrug || 0))), qmTo(q2, qaTo(q2, Y1, -S.sg * fwd * k * 2), qaTo(q3, Z1, S.sg * up * k * 2))));
    }
    P.place(S.arm.a);
    P.place(S.leg.a);
  }
}

export function footFrame(ft) {
  if (ft.q) return ft.q;
  return qm(uprightTo(q1, ft.yaw), qaTo(q2, X1, ft.pitch || 0));
}

export function setLeg(P, S, ft, hip = P.q[1]) {
  const pole = ft.pole || normTo(t1, addTo(t1, qrotTo(t1, hip, Z1), mulTo(t2, qrotTo(t2, hip, X1), 0.25 * S.sg)));
  solveLimb(P, S.leg, ft.at, pole, ft.soft ?? 0.015);
  let q = footFrame(ft);
  // Keep the ankle inside a plausible range of the shin.
  const rel = qrelTo(q1, P.q[S.leg.b], q), r = rvTo(t1, rel), l = len(r), lim = ft.limit ?? 1.25;
  if (l > lim) q = qm(P.q[S.leg.b], qrvTo(q1, mulTo(t1, r, lim / l)));
  P.q[S.foot] = q;
  P.place(S.ball);
  P.q[S.ball] = ft.flat ? qm(q, qaTo(q1, X1, -Math.max(0, ft.pitch || 0) * 0.8)) : q;
}

export function setArm(P, S, h) {
  const chest = P.q[4];
  let hq = h.q;
  if (!hq && h.f) hq = handFrame(S, h.f, h.n);
  let wrist = h.at;
  const pole = h.pole || normTo(t3, addTo(t3, addTo(t3, mulTo(t3, qrotTo(t3, chest, Y1), -1), mulTo(t2, qrotTo(t2, chest, X1), 0.7 * S.sg)), mulTo(t2, qrotTo(t2, chest, Z1), -0.3)));
  if (!h.wrist) wrist = hq ? maddTo(t4, h.at, qrotTo(t4, hq, S.palmAt), -P.k) : maddTo(t4, h.at, normTo(t4, subTo(t4, h.at, P.p[S.arm.a])), -0.09 * P.k);
  solveLimb(P, S.arm, wrist, pole, h.soft ?? 0.03);
  if (!hq) {
    P.q[S.hand] = P.q[S.arm.b];
  } else {
    // Limit wrist bend, and pass half the twist to the forearm.
    const L = normTo(t5, subTo(t5, P.p[S.hand], P.p[S.arm.b]));
    const fd = qrotTo(t1, hq, S.handDir);
    const bend = Math.acos(clamp(dot(fd, L), -1, 1)), lim = h.limit ?? 1.25;
    if (bend > lim) {
      const ax = normTo(t1, crossTo(t1, L, fd), qrotTo(t2, P.q[S.arm.b], S.arm.H));
      hq = qm(qaTo(q1, ax, lim - bend), hq);
    }
    P.q[S.hand] = hq;
    const o2 = rejectTo(t1, qrotTo(t1, P.q[S.arm.b], S.palm), L), w2 = rejectTo(t2, qrotTo(t2, hq, S.palm), L);
    if (len(o2) > 0.2 && len(w2) > 0.2) {
      const tw = Math.atan2(dot(crossTo(t3, o2, w2), L), dot(o2, w2));
      P.q[S.arm.b] = qm(qaTo(q1, L, clamp(tw, -2.2, 2.2) * 0.55), P.q[S.arm.b]);
    }
  }
}

export function build(P, f) {
  setTrunk(P, f);
  for (const S of SIDES) {
    setLeg(P, S, f.feet[S.i]);
    setArm(P, S, f.hands[S.i]);
    P.curl[S.i] = f.hands[S.i].curl ?? 0.35;
    P.planted[S.i] = !!f.feet[S.i].planted;
  }
  P.socket = f.socket || null;
  finish(P);
  return P;
}

// Reads controls back out of any pose, so a clip can be edited by IK.
export function readFig(P) {
  const f = { pos: P.p[1].slice(), hip: P.q[1], chest: P.q[4], head: P.q[6], yaw: P.yaw, root: P.root.slice(), feet: [], hands: [], reach: 0 };
  for (const S of SIDES) {
    const bend = (L, fb) => { const a = P.p[L.a], m = P.p[L.b], e = P.p[L.c], n = norm(sub(e, a)); const v = reject(sub(m, a), n); const hinge = qrot(P.q[L.a], L.H); const w = norm(cross(n, hinge)); return len(v) > 0.03 ? norm(v) : w || fb; };
    f.feet.push({ at: P.p[S.foot].slice(), q: P.q[S.foot], pole: bend(S.leg), soft: 0 });
    f.hands.push({ at: P.p[S.hand].slice(), q: P.q[S.hand], pole: bend(S.arm), wrist: true, soft: 0 });
  }
  f.socket = { p: mul(qrot(qi(P.q[B.hand_r]), sub(P.p[B.socket_ball], P.p[B.hand_r])), 1 / P.k), q: qm(qi(P.q[B.hand_r]), P.q[B.socket_ball]) };
  return f;
}

// Head frame looking along `look`, kept within `lim` radians of the chest.
export function lookFrame(chest, look, lim = 1.1, upHint) {
  const up = upHint || qrotTo(t1, chest, Y1);
  const F = normTo(t2, look), L = normTo(t3, crossTo(t3, up, F), qrotTo(t4, chest, X1)), U = crossTo(t1, F, L);
  const want = qmTo(q1, frameYXTo(q1, U, L), QI);
  const r = rvTo(t1, qmTo(q1, want, qiTo(q2, chest)));
  return qm(qrvTo(q1, clampLenTo(t1, r, lim)), chest);
}
