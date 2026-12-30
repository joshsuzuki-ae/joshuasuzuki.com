// The shared 28-bone skeleton as the animation layer sees it, measured from
// whatever rest pose a model brings. Rig space: yards, +Y up, +Z forward,
// +X to the player's left, identity rotations at rest.
import { BONES, B, NB, PARENT, makeRig, makePose, makeFK, forward, forwardBone } from "./locomotion/rig.js";
import { add, sub, mul, mad, mix, dot, cross, len, norm, perp, get3, get4, put3, put4, ID, qi, qm, qv, qa, qs, between, frame, angleAbout, UP, LEFT, FWD } from "./vec.js";
import { clamp, qnlerp } from "./locomotion/math.js";
import { v3, v4, set3, set4, copy3, addTo, subTo, mulTo, madTo, crossTo, normTo, perpTo, get3To, get4To, pTo, qTo, qmTo, qvTo, qaTo, qsTo, betweenTo, frameTo } from "./scratch.js";

export { BONES, B, NB, PARENT, makeFK };
export const SIDES = ["l", "r"];

// bones: [{ name, parent, at }] in any order. Returns parent-relative
// offsets in the canonical order. A missing optional bone gets a stand-in.
const OPTIONAL = { fingers_l: 1, fingers_r: 1, pad_l: 1, pad_r: 1, socket_ball: 1, clavicle_l: 1, clavicle_r: 1, ball_l: 1, ball_r: 1 };
export function restFrom(bones) {
  const W = bones.map(() => null);
  const world = (i) => W[i] || (W[i] = bones[i].parent < 0 ? bones[i].at.slice() : add(world(bones[i].parent), bones[i].at));
  const at = {};
  bones.forEach((b, i) => { const n = b.name === "Head" ? "head" : b.name; at[n] = world(i); });
  for (const n of BONES) if (!at[n] && !OPTIONAL[n]) throw new Error(`skeleton: no bone named ${n}`);
  at.root = [0, 0, 0];
  for (const [s, sg] of [["l", 1], ["r", -1]]) {
    at[`clavicle_${s}`] ||= [0.11 * at[`upperarm_${s}`][0], at[`upperarm_${s}`][1] + 0.03, at[`upperarm_${s}`][2]];
    at[`pad_${s}`] ||= add(at[`upperarm_${s}`], [0, 0.03, 0]);
    at[`fingers_${s}`] ||= mad(at[`hand_${s}`], norm(sub(at[`hand_${s}`], at[`lowerarm_${s}`])), 0.13);
    at[`ball_${s}`] ||= [at[`foot_${s}`][0] + 0.005 * sg, at[`foot_${s}`][1] * 0.27, at[`foot_${s}`][2] + 0.15];
  }
  const H = handRest(sub(at.fingers_r, at.hand_r), -1);
  at.socket_ball ||= add(at.hand_r, mad(mad(mul(H.fwd, 0.093), H.palm, 0.082), H.thumb, 0.022));
  const rest = new Float32Array(NB * 3);
  for (let i = 1; i < NB; i++) rest.set(sub(at[BONES[i]], at[BONES[PARENT[i]]]), i * 3);
  return rest;
}

// Finger, thumb and palm directions of a hand at rest, from the wrist to
// the middle knuckle. `hint` is roughly where the left palm faces.
const PALM_HINT = [-0.7748, -0.6319, -0.0211], FWD_FIX = [0.4219, -0.5416, 0.7271];
function handRest(f, sg, cal) {
  let fwd = norm(f), hint = [PALM_HINT[0] * sg, PALM_HINT[1], PALM_HINT[2]];
  // The shared rig's own hands, measured from the knuckles.
  const own = norm([0.057 * sg, -0.063, 0.103]);
  if (cal && cal.fwd && cal.palm) { fwd = norm([cal.fwd[0] * sg, cal.fwd[1], cal.fwd[2]]); hint = [cal.palm[0] * sg, cal.palm[1], cal.palm[2]]; }
  else if (dot(fwd, own) > 0.999) fwd = norm([FWD_FIX[0] * sg, FWD_FIX[1], FWD_FIX[2]]);
  else if (Math.abs(dot(norm(hint), fwd)) > 0.95) hint = [0, 0, 1];
  const palm = norm(perp(hint, fwd), [0, -1, 0]);
  return { fwd, palm, thumb: mul(cross(palm, fwd), sg) };
}

// Calibration can be overridden per model through `cal`:
// { hand: { fwd, palm } (left hand), chest: { front, back, half }, head: { mid, top, eye } }.
export function createSkeleton(rest, cal = {}) {
  const rig = makeRig(rest), r = (i) => get3(rig.rest, i * 3), w = (i) => get3(rig.world, i * 3);
  const limb = (a, b, c, hinge, extra = 0) => {
    const u = r(b), l = r(c), U = norm(u), L = norm(l);
    let H = hinge || cross(U, L);
    // A straight rest arm bends forward.
    if (len(H) < 0.08) H = cross(U, FWD);
    H = norm(H);
    const lu = len(u), ll = len(l);
    return { a, b, c, U, L, H, lu, ll, reach: lu + ll + extra, invU: qi(frame(U, H)), invL: qi(frame(L, H)) };
  };
  const sides = SIDES.map((s, i) => {
    const sg = i ? -1 : 1, n = (x) => B[`${x}_${s}`];
    const f = r(n("fingers")), H = handRest(f, sg, cal.hand), palmLen = len(f) * 0.68;
    const arm = limb(n("upperarm"), n("lowerarm"), n("hand"), null, palmLen);
    const leg = limb(n("thigh"), n("calf"), n("foot"), LEFT);
    const F = norm(r(n("ball")));
    return {
      i, s, sg, arm, leg, ...H, palmLen, curl: cross(H.fwd, H.palm), invHand: qi(frame(H.fwd, H.palm)),
      clav: n("clavicle"), hand: n("hand"), fingers: n("fingers"), pad: n("pad"), foot: n("foot"), toe: n("ball"),
      ankle: w(n("foot"))[1], ball: w(n("ball"))[1], toeOff: r(n("ball")),
      // The source figures' foot lies at this slope when flat.
      invFoot: qi(frame(norm([F[0], -0.05 * Math.hypot(F[0], F[2]) / 0.15, F[2]]), LEFT)),
      // Hinge in the body's frame when the arm hangs and the leg stands.
      armHint: norm(cross([sg * 0.25, -1, 0], FWD)),
    };
  });
  const hip = w(B.thigh_l), sh = w(B.upperarm_l), ch = w(B.spine_03), head = w(B.head);
  const torso = sh[1] - hip[1];
  return {
    rig, rest: rig.rest, sides, torso,
    // Target rig units per unit of the source figures.
    fit: clamp((sides[0].leg.reach + sides[0].ankle) / (0.94 + 0.085), 0.6, 1.6) * 0.99,
    shoulder: sh, hip, headAt: head, chestAt: ch,
    chest: { front: 0.22, back: 0.12, half: 0.19, ...(cal.chest || {}) }, // from spine_03
    head: { mid: [0, 0.04, 0.015], top: [0, 0.23, 0.015], eye: [0, 0.035, 0.1], radius: 0.16, ...(cal.head || {}) },
    socket: r(B.socket_ball),
  };
}

// Measures girth and helmet size from a model's meshes, so another sculpt
// keeps hands and the ball outside its chest.
export function measure(model) {
  const out = {};
  if (!model.prims || !model.prims.length) return out;
  const rest = restFrom(model.bones), rig = makeRig(rest), C = get3(rig.world, B.spine_03 * 3), H = get3(rig.world, B.head * 3), S = get3(rig.world, B.upperarm_l * 3);
  const names = model.bones.map((b) => b.name);
  let front = -1, back = 1, half = 0;
  const lo = [9, 9, 9], hi = [-9, -9, -9];
  for (const p of model.prims) {
    if (!p.joints) continue;
    for (let v = 0; v < p.pos.length / 3; v += 2) {
      const n = names[p.joints[v * 4]], x = p.pos[v * 3] - C[0], y = p.pos[v * 3 + 1], z = p.pos[v * 3 + 2] - C[2];
      if (/^(head|Head)$/.test(n)) {
        if (p.material && /facemask/.test(p.material.name)) continue;
        for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p.pos[v * 3 + k]); hi[k] = Math.max(hi[k], p.pos[v * 3 + k]); }
      } else if (/spine|pelvis|clavicle/.test(n) && y > C[1] - 0.08 && y < C[1] + 0.5 * (S[1] - C[1])) {
        half = Math.max(half, Math.abs(x));
        if (Math.abs(x) < S[0] * 0.75) { front = Math.max(front, z); back = Math.min(back, z); }
      }
    }
  }
  if (half > 0) out.chest = { front, back: -back, half };
  if (hi[1] > lo[1]) { const mid = sub(mix(lo, hi, 0.5), H); out.head = { mid: [0, mid[1], mid[2]], top: [0, hi[1] - H[1] + 0.04, mid[2]], eye: [0, mid[1], mid[2] + 0.09], radius: (hi[1] - lo[1]) / 2 }; }
  return out;
}

// ---------------------------------------------------------------- poses
export function newPose(sk) { const p = makePose(); p.s = Float32Array.from(sk.socket); return p; }
export function copy(o, a) {
  o.q.set(a.q);
  const p = o.p, ap = a.p; p[0] = ap[0]; p[1] = ap[1]; p[2] = ap[2];
  o.c[0] = a.c[0]; o.c[1] = a.c[1];
  if (a.s) { const s = o.s, as = a.s; s[0] = as[0]; s[1] = as[1]; s[2] = as[2]; }
  return o;
}
function blendRow(o, a, b, k) { for (let i = 0; i < o.length; i++) o[i] = a[i] + (b[i] - a[i]) * k; }
// o = mix(a, b, t); `mask` scales t per bone.
export function blend(o, a, b, t, mask = null) {
  for (let i = 1; i < NB; i++) {
    const k = mask ? t * mask[i] : t, j = i * 4;
    if (k <= 0) { if (o !== a) { o.q[j] = a.q[j]; o.q[j + 1] = a.q[j + 1]; o.q[j + 2] = a.q[j + 2]; o.q[j + 3] = a.q[j + 3]; } }
    else qnlerp(o.q, j, a.q, j, b.q, j, k);
  }
  const k = mask ? t * mask[1] : t;
  blendRow(o.p, a.p, b.p, k); blendRow(o.c, a.c, b.c, k);
  if (a.s && b.s) blendRow(o.s, a.s, b.s, mask ? t * mask[27] : t);
  return o;
}
// Working arrays of the functions below. None of them leaves this file.
const tv = v3(), tq = v4(), S0 = v3(), u0 = v3(), v0 = v3(), a0 = v3(), a1 = v3(), q0 = v4(), q1 = v4(), lq = v4(), hq0 = v4();
export const fkOf = (sk, pose, fk) => {
  forward(sk.rig, pose, fk);
  if (pose.s) { const g = fk.gp; qvTo(tv, get4To(tq, fk.gq, 80), pose.s); g[81] = g[60] + tv[0]; g[82] = g[61] + tv[1]; g[83] = g[62] + tv[2]; }
  return fk;
};
export const P = (fk, i) => get3(fk.gp, i * 3);
export const Q = (fk, i) => get4(fk.gq, i * 4);
export const at = (fk, i, off) => { const g = fk.gp, o = i * 3; qvTo(tv, qTo(tq, fk, i), off); return [g[o] + tv[0], g[o + 1] + tv[1], g[o + 2] + tv[2]]; };
// Sets a bone's rig-space rotation, writing its local one.
export function setQ(sk, pose, fk, i, q) {
  put4(fk.gq, i * 4, q);
  if (i === 1) { put4(pose.q, 4, q); return; }
  const g = fk.gq, o = PARENT[i] * 4;
  set4(tq, -g[o], -g[o + 1], -g[o + 2], g[o + 3]);
  put4(pose.q, i * 4, qmTo(tq, tq, q));
}
export const place = (sk, pose, fk, i) => forwardBone(sk.rig, pose.q, fk, i);

// Moves a pose from one root frame into another (frames: {x, y, face, k}).
export function rebase(pose, from, to) {
  const d = from.face - to.face, dx = from.x - to.x, dy = from.y - to.y;
  if (Math.abs(d) < 1e-7 && Math.abs(dx) + Math.abs(dy) < 1e-7) return pose;
  put3(pose.p, 0, toLocalTo(tv, to, toWorldTo(tv, from, pose.p)));
  put4(pose.q, 4, qmTo(tq, qaTo(tq, UP, d), get4To(q0, pose.q, 4)));
  return pose;
}
export function toWorldTo(o, f, v) {
  const c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
  return set3(o, f.x + v[2] * c - v[0] * s, f.y + v[2] * s + v[0] * c, v[1] * f.k);
}
export function toLocalTo(o, f, v) {
  const c = Math.cos(f.face), s = Math.sin(f.face), dx = (v[0] - f.x) / f.k, dy = (v[1] - f.y) / f.k;
  return set3(o, -dx * s + dy * c, v[2] / f.k, dx * c + dy * s);
}
export function toWorld(f, v) {
  const c = Math.cos(f.face) * f.k, s = Math.sin(f.face) * f.k;
  return [f.x + v[2] * c - v[0] * s, f.y + v[2] * s + v[0] * c, v[1] * f.k];
}
export function dirWorld(f, v) {
  const c = Math.cos(f.face), s = Math.sin(f.face);
  return [v[2] * c - v[0] * s, v[2] * s + v[0] * c, v[1]];
}
export function toLocal(f, v) {
  const c = Math.cos(f.face), s = Math.sin(f.face), dx = (v[0] - f.x) / f.k, dy = (v[1] - f.y) / f.k;
  return [-dx * s + dy * c, v[2] / f.k, dx * c + dy * s];
}

// ---------------------------------------------------------------- IK
// Two-bone solve. Returns { mid, end, hinge }. `pole` is the direction the
// middle joint bends toward; `l2` may reach past the second bone.
const solved = () => ({ mid: v3(), end: v3(), hinge: v3(), n: v3(), b: v3() });
const SOL = solved();
function solveTo(o, S, T, l1, l2, pole, soft, minR) {
  const n = subTo(o.n, T, S), b = o.b;
  let r = len(n);
  if (r > 1e-6) mulTo(n, n, 1 / r); else set3(n, 0, -1, 0);
  const max = l1 + l2 - 0.001;
  if (soft > 0 && r > max - soft) r = max - soft + soft * (1 - Math.exp((max - soft - r) / soft));
  r = clamp(r, Math.max(Math.abs(l1 - l2) + 0.01, minR), max);
  perpTo(b, pole, n);
  if (dot(b, b) < 1e-10) perpTo(b, crossTo(b, n, LEFT), n);
  normTo(b, b, FWD);
  const x = (l1 * l1 - l2 * l2 + r * r) / (2 * r), h = Math.sqrt(Math.max(0, l1 * l1 - x * x));
  madTo(o.mid, madTo(o.mid, S, n, x), b, h); madTo(o.end, S, n, r); crossTo(o.hinge, b, n);
  return o;
}
const c3 = (v) => [v[0], v[1], v[2]];
export function solve2(S, T, l1, l2, pole, soft = 0.025, minR = 0.12) {
  const o = solveTo(SOL, S, T, l1, l2, pole, soft, minR);
  return { mid: c3(o.mid), end: c3(o.end), hinge: c3(o.hinge), n: c3(o.n), b: c3(o.b) };
}
// The same, in arrays that hold only until the next solve.
export const solveNow = (S, T, l1, l2, pole, soft = 0.025, minR = 0.12) => solveTo(SOL, S, T, l1, l2, pole, soft, minR);
function setLimb(sk, pose, fk, L, S, sol) {
  const u = normTo(u0, subTo(u0, sol.mid, S)), v = normTo(v0, subTo(v0, sol.end, sol.mid));
  setQ(sk, pose, fk, L.a, qmTo(q0, frameTo(q0, u, sol.hinge), L.invU));
  put3(fk.gp, L.b * 3, sol.mid);
  setQ(sk, pose, fk, L.b, qmTo(q0, frameTo(q0, v, sol.hinge), L.invL));
  put3(fk.gp, L.c * 3, madTo(u0, sol.mid, v, L.ll));
  return v;
}
export function setLeg(sk, pose, fk, i, T, pole, footQ, toeQ = null, soft = 0.02) {
  const s = sk.sides[i], S = pTo(S0, fk, s.leg.a), sol = solveTo(SOL, S, T, s.leg.lu, s.leg.ll, pole, soft, 0.12);
  setLimb(sk, pose, fk, s.leg, S, sol);
  if (footQ) setQ(sk, pose, fk, s.foot, footQ); else setQ(sk, pose, fk, s.foot, qTo(q1, fk, s.foot));
  put3(fk.gp, s.toe * 3, addTo(u0, sol.end, qvTo(u0, qTo(q0, fk, s.foot), s.toeOff)));
  if (toeQ) setQ(sk, pose, fk, s.toe, toeQ); else place(sk, pose, fk, s.toe);
}
const hv = v3();
export const handQTo = (o, s, fwd, palm) => qmTo(o, frameTo(o, normTo(hv, fwd), palm), s.invHand);
export const handQ = (s, fwd, palm) => handQTo([0, 0, 0, 1], s, fwd, palm);
// Rotation whose +Z is `nose` and +Y near `palm` (the ball socket's frame).
export function socketQ(nose, y) {
  const Z = normTo(u0, nose), Y = perpTo(v0, y, Z);
  if (len(Y) > 1e-9) normTo(Y, Y); else normTo(Y, perpTo(a0, UP, Z), FWD);
  return frameTo([0, 0, 0, 1], Y, crossTo(a0, Y, Z));
}

// Arms. T is the wrist, or the middle of the palm when `palm` is set.
// hand: rig-space hand rotation, or null for a straight wrist.
// Returns the solve, in arrays that hold only until the next solve.
export function setArm(sk, pose, fk, i, T, pole, { palm = false, hand = null, curl = 0.15, soft = 0.025, twist = 0.55 } = {}) {
  const s = sk.sides[i], L = s.arm, S = pTo(S0, fk, L.a), l2 = L.ll + (palm ? s.palmLen : 0);
  const sol = solveTo(SOL, S, T, L.lu, l2, pole, soft, 0.16);
  const fa = setLimb(sk, pose, fk, L, S, sol);
  let hq = hand;
  if (!hq) hq = handQTo(hq0, s, fa, mulTo(a0, sol.hinge, s.sg)); // thumb leads the bend
  else {
    // The forearm takes part of the hand's roll.
    qTo(lq, fk, L.b);
    perpTo(a0, qvTo(a0, lq, s.thumb), fa);
    perpTo(a1, qvTo(a1, qmTo(q0, betweenTo(q0, qvTo(a1, hq, s.fwd), fa), hq), s.thumb), fa);
    const ang = clamp(angleAbout(a0, a1, fa), -1.7, 1.7) * twist;
    setQ(sk, pose, fk, L.b, qmTo(q0, qaTo(q0, fa, ang), lq));
  }
  setQ(sk, pose, fk, s.hand, hq);
  setCurl(sk, pose, fk, i, curl);
  setPad(sk, pose, fk, i);
  return sol;
}
export function setCurl(sk, pose, fk, i, ang) {
  const s = sk.sides[i];
  put4(pose.q, s.fingers * 4, qaTo(tq, s.curl, ang));
  place(sk, pose, fk, s.fingers);
}
const PAD = 0.45;
export function setPad(sk, pose, fk, i) {
  const s = sk.sides[i], sw = betweenTo(tq, s.arm.U, qvTo(tv, get4To(tq, pose.q, s.arm.a * 4), s.arm.U));
  put4(pose.q, s.pad * 4, qsTo(tq, ID, sw, PAD));
  place(sk, pose, fk, s.pad);
}
