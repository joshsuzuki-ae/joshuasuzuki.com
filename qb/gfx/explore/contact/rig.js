// The 28-bone rig of the glTF players, posed in world space.
//
// World: yards, x across the field, y downfield, z up; `yaw` is the sim's
// facing (radians, 0 = +x). Bone-local axes are the glTF ones: +X to the
// player's left, +Y up, +Z forward. A Pose holds every bone's world
// position and world rotation; toLocal() turns it into what three.js bones
// take.
import { add, sub, mul, norm, cross, dot, len, mix, clamp, qm, qi, qa, qrot, qbasis, qbetween, frameYX, slerp, lerpA, wrap, qn, smooth } from "./math.js";

const SKELETON = [
  ["root", -1, [0, 0, 0]],
  ["pelvis", 0, [0, 1.13502, 0]],
  ["spine_01", 1, [0, 0.10132, -0.03771]],
  ["spine_02", 2, [0, 0.07485, 0.0111]],
  ["spine_03", 3, [0, 0.07141, -0.00978]],
  ["neck_01", 4, [0, 0.40678, 0.04606]],
  ["head", 5, [0, 0.11486, 0.03779]],
  ["clavicle_l", 4, [0.0272, 0.31836, 0.06054]],
  ["upperarm_l", 7, [0.22016, -0.03346, -0.00696]],
  ["lowerarm_l", 8, [0.20058, -0.225, -0.00258]],
  ["hand_l", 9, [0.16086, -0.15472, 0.23076]],
  ["fingers_l", 10, [0.0573, -0.06326, 0.10266]],
  ["thigh_l", 1, [0.12905, -0.00679, -0.01247]],
  ["calf_l", 12, [0.04545, -0.49131, 0.04066]],
  ["foot_l", 13, [0.06379, -0.5318, -0.01468]],
  ["ball_l", 14, [0.00512, -0.07559, 0.15129]],
  ["pad_l", 7, [0.22016, -0.00065, -0.00696]],
  ["clavicle_r", 4, [-0.0272, 0.31836, 0.06054]],
  ["upperarm_r", 17, [-0.22016, -0.03346, -0.00696]],
  ["lowerarm_r", 18, [-0.20058, -0.225, -0.00258]],
  ["hand_r", 19, [-0.16086, -0.15472, 0.23076]],
  ["fingers_r", 20, [-0.0573, -0.06326, 0.10266]],
  ["thigh_r", 1, [-0.12905, -0.00679, -0.01247]],
  ["calf_r", 22, [-0.04545, -0.49131, 0.04066]],
  ["foot_r", 23, [-0.06379, -0.5318, -0.01468]],
  ["ball_r", 24, [-0.00512, -0.07559, 0.15129]],
  ["pad_r", 17, [-0.22016, -0.00065, -0.00696]],
  ["socket_ball", 20, [0.03463, -0.09005, 0.08086]],
];

export const BONES = SKELETON.map(([name, parent, at]) => ({ name, parent, at }));
export const B = Object.fromEntries(BONES.map((b, i) => [b.name, i]));
export const NB = BONES.length;

// Per-build scale and mass (kg).
export const BUILDS = {
  receiver: { scale: 0.98, mass: 92 },
  quarterback: { scale: 1.01, mass: 102 },
  lineman: { scale: 1.05, mass: 138 },
};

// glTF axes -> world for a player facing +x.
const G2W = qbasis([0, 1, 0], [0, 0, 1], [1, 0, 0]);
// World rotation of an upright body facing `yaw`.
export const upright = (yaw) => qm(qa([0, 0, 1], yaw), G2W);
// Body frame from a left and an up direction (up wins).
export function bodyFrame(up, left) {
  const Y = norm(up), X = norm(sub(left, mul(Y, dot(left, Y))), [0, 1, 0]);
  return qbasis(X, Y, cross(X, Y));
}
// Upright body tipped: pitch forward (+), roll to the left (+), twist left (+).
export function tipped(yaw, pitch = 0, roll = 0, twist = 0) {
  return qm(qm(upright(yaw + twist), qa([1, 0, 0], pitch)), qa([0, 0, 1], -roll));
}
export const leftOf = (q) => qrot(q, [1, 0, 0]);
export const upOf = (q) => qrot(q, [0, 1, 0]);
export const fwdOf = (q) => qrot(q, [0, 0, 1]);

export class Pose {
  constructor(build = "receiver", scale = 1) {
    const b = BUILDS[build] || BUILDS.receiver;
    this.build = BUILDS[build] ? build : "receiver";
    this.k = b.scale * scale;
    this.mass = b.mass;
    this.p = BONES.map(() => [0, 0, 0]);
    this.q = BONES.map(() => [0, 0, 0, 1]);
    // Ground spot the feet are measured from, and the facing.
    this.root = [0, 0, 0];
    this.yaw = 0;
    // Per side [left, right]: where hands aim and how planted feet are, for metrics.
    this.grip = [null, null];
    this.planted = [false, false];
    // Finger curl 0..1.
    this.curl = [0.35, 0.35];
  }
  off(i) { const a = BONES[i].at; return [a[0] * this.k, a[1] * this.k, a[2] * this.k]; }
  // World point of a bone-local offset (unscaled glTF units).
  at(i, o) { return add(this.p[i], qrot(this.q[i], [o[0] * this.k, o[1] * this.k, o[2] * this.k])); }
  place(i) { const par = BONES[i].parent; this.p[i] = add(this.p[par], qrot(this.q[par], this.off(i))); return this.p[i]; }
  copy(o) {
    this.build = o.build; this.k = o.k; this.mass = o.mass;
    for (let i = 0; i < NB; i++) { this.p[i] = o.p[i].slice(); this.q[i] = o.q[i].slice(); }
    this.root = o.root.slice(); this.yaw = o.yaw;
    this.grip = o.grip.map((g) => (g ? g.slice() : null));
    this.planted = o.planted.slice(); this.curl = o.curl.slice();
    return this;
  }
  clone() { return new Pose().copy(this); }
  shift(d) { for (let i = 0; i < NB; i++) this.p[i] = add(this.p[i], d); this.root = add(this.root, d); this.grip = this.grip.map((g) => (g ? add(g, d) : null)); return this; }
}

const qdot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
const flip = (q) => q.map((v) => -v);
// With `mem`, a blend that runs over several frames keeps each bone turning the same way round.
function kept(mem, i, a, b, t) {
  if (!mem) return slerp(a, b, t);
  const m = mem[i];
  const A = m ? (qdot(m[0], a) < 0 ? flip(a) : a) : a, B = m ? (qdot(m[1], b) < 0 ? flip(b) : b) : qdot(a, b) < 0 ? flip(b) : b;
  mem[i] = [A, B];
  return qdot(A, B) < -0.9 ? slerp(a, b, t) : slerp(A, B, t, 1);
}

// How far hips at rotation `a` turn about the vertical to reach `b`.
const turnBetween = (a, b) => { const r = qm(b, qi(a)); return 2 * Math.atan2(r[2], r[3]); };
const local = (P, i) => qm(qi(P.q[BONES[i].parent]), P.q[i]);
const near = (q, to) => (qdot(q, to) < 0 ? flip(q) : q);

// Which way round each bone turns in one stretch of blending from `a` to
// `b`, settled from a single moment of it. Frames of that stretch may then
// be drawn in any order, and bones about half a turn apart keep going the
// same way. `followWay` gives one run of playback a copy that also
// remembers the way it went, for when the pose underneath is nothing like
// the one recorded.
export function blendWay(a, b) {
  const way = { turn: wrap(turnBetween(a.q[1], b.q[1])), from: [], to: [], via: [] };
  for (let i = 2; i < NB; i++) {
    const A = (way.from[i] = local(a, i)), Z = (way.to[i] = near(local(b, i), A));
    way.via[i] = qn(A.map((v, k) => v + Z[k]));
  }
  return way;
}
export const followWay = (way) => ({ ...way, of: way, held: false, from: way.from.slice(), to: way.to.slice() });
function guided(way, i, a, b, t) {
  const A = near(a, way.from[i]), Z = near(b, way.to[i]), d = qdot(A, Z);
  if (way.of) { way.from[i] = A; if (d >= -0.9) way.to[i] = Z; }
  if (d < -0.9) return slerp(a, b, t);
  const s = smooth((0.5 - d) / 0.5);
  if (!s) return slerp(A, Z, t, 1);
  // Far apart, pass by way of the middle that was settled on.
  const m = qn(A.map((v, k) => v + Z[k] + s * way.via[i][k]));
  return slerp(slerp(A, m, t, 1), slerp(m, Z, t, 1), t, 1);
}

// Blends two world poses through their local rotations. `way` comes from
// blendWay().
export function blendPose(out, a, b, t, mem, way) {
  const la = [], lb = [];
  for (let i = 1; i < NB; i++) {
    if (i === 1) { la[i] = a.q[i]; lb[i] = b.q[i]; continue; }
    const par = BONES[i].parent;
    la[i] = qm(qi(a.q[par]), a.q[i]); lb[i] = qm(qi(b.q[par]), b.q[i]);
  }
  const sock = mix(qrot(qi(a.q[B.hand_r]), sub(a.p[B.socket_ball], a.p[B.hand_r])), qrot(qi(b.q[B.hand_r]), sub(b.p[B.socket_ball], b.p[B.hand_r])), t);
  if (out.k !== b.k) { out.k = b.k; out.build = b.build; out.mass = b.mass; }
  out.root = mix(a.root, b.root, t); out.yaw = lerpA(a.yaw, b.yaw, t);
  out.q[0] = upright(out.yaw); out.p[0] = out.root.slice();
  out.p[1] = mix(a.p[1], b.p[1], t);
  if (!way) out.q[1] = kept(mem, 1, la[1], lb[1], t);
  else {
    const y = turnBetween(la[1], lb[1]), up = [0, 0, 1], rest = qm(qi(qa(up, y)), qm(lb[1], qi(la[1])));
    // Far from what was recorded, the shorter way is the better guess.
    let turn = way.turn + wrap(y - way.turn);
    if (!way.held && Math.abs(turn - way.turn) > 1.5) turn = wrap(y);
    if (way.of) { way.turn = turn; way.held = true; }
    out.q[1] = qm(qa(up, turn * t), qm(slerp([0, 0, 0, 1], rest, t), la[1]));
  }
  for (let i = 2; i < NB; i++) {
    const par = BONES[i].parent;
    out.q[i] = qm(out.q[par], way ? guided(way, i, la[i], lb[i], t) : kept(mem, i, la[i], lb[i], t));
    if (i === B.socket_ball) out.p[i] = add(out.p[par], qrot(out.q[par], sock)); else out.place(i);
  }
  out.curl = [a.curl[0] + (b.curl[0] - a.curl[0]) * t, a.curl[1] + (b.curl[1] - a.curl[1]) * t];
  out.grip = (t < 0.5 ? a : b).grip; out.planted = t > 0.8 ? b.planted : [false, false];
  return out;
}

// ---- Limb geometry in rest space.
export const SIDES = ["l", "r"].map((s, i) => {
  const sg = i === 0 ? 1 : -1;
  const n = (x) => B[`${x}_${s}`];
  const limb = (a, b, c, hinge) => {
    const u = BONES[b].at, l = BONES[c].at;
    const U = norm(u), L = norm(l), H = norm(hinge || cross(U, L));
    return { a, b, c, lu: len(u), ll: len(l), U, L, H, invU: qi(frameYX(U, H)), invL: qi(frameYX(L, H)) };
  };
  const handDir = norm(BONES[n("fingers")].at);
  // Palm normal and finger direction in rest space.
  const palm = norm(sub([-sg * 0.8, -0.55, -0.1], mul(handDir, dot([-sg * 0.8, -0.55, -0.1], handDir))));
  return {
    i, s, sg,
    clav: n("clavicle"), pad: n("pad"), hand: n("hand"), fingers: n("fingers"), foot: n("foot"), ball: n("ball"),
    // Hinge = forward x down for legs (points to the player's left).
    arm: limb(n("upperarm"), n("lowerarm"), n("hand")),
    leg: limb(n("thigh"), n("calf"), n("foot"), [1, 0, 0]),
    handDir, palm, invHand: qi(frameYX(handDir, palm)),
    palmAt: add(mul(handDir, 0.09), mul(palm, 0.0)),
  };
});

// Two-bone IK. Sets world rotations/positions of bones a, b and position of c.
// `pole` is the direction the middle joint bends toward.
export function solveLimb(pose, L, target, pole, soft = 0.02) {
  const k = pose.k, A = L.lu * k, C = L.ll * k, o = pose.p[L.a];
  const d = sub(target, o);
  let r = len(d);
  const n = r > 1e-6 ? mul(d, 1 / r) : [0, 0, -1];
  const max = A + C - 1e-4, z = soft * k;
  if (z > 0 && r > max - z) r = max - z + z * (1 - Math.exp(-(r - (max - z)) / z));
  r = clamp(r, Math.abs(A - C) + 0.08 * k, max);
  let pv = sub(pole, mul(n, dot(pole, n)));
  if (len(pv) < 1e-4) pv = cross(n, [0.3, 0.5, 0.8]);
  pv = norm(pv);
  const x = (A * A - C * C + r * r) / (2 * r), h = Math.sqrt(Math.max(0, A * A - x * x));
  const m = add(add(o, mul(n, x)), mul(pv, h)), e = add(o, mul(n, r));
  setLimb(pose, L, m, e, cross(pv, n));
  return e;
}
// Orients a limb's bones given the joint positions and the hinge axis
// (hinge = cross(bend direction, reach direction)).
export function setLimb(pose, L, m, e, hinge) {
  const U = norm(sub(m, pose.p[L.a])), V = norm(sub(e, m));
  pose.q[L.a] = qm(frameYX(U, hinge), L.invU);
  pose.q[L.b] = qm(frameYX(V, hinge), L.invL);
  pose.place(L.b); pose.place(L.c);
}
// Hand rotation with fingers along `f` and the palm facing `n`.
export const handFrame = (S, f, n) => qm(frameYX(f, n), S.invHand);

// Pads follow part of the upper arm's lift; fingers curl; all else hangs off parents.
export function finish(pose) {
  for (const S of SIDES) {
    const rel = qm(qi(pose.q[S.clav]), pose.q[S.arm.a]);
    const swing = qbetween(S.arm.U, qrot(rel, S.arm.U));
    pose.q[S.pad] = qm(pose.q[S.clav], slerp([0, 0, 0, 1], swing, 0.3));
    pose.place(S.pad);
    pose.place(S.fingers);
    pose.q[S.fingers] = qm(pose.q[S.hand], qa(norm(cross(S.handDir, S.palm)), -0.25 + 0.9 * pose.curl[S.i]));
    pose.place(S.ball);
  }
  if (pose.socket) { pose.p[B.socket_ball] = pose.at(B.hand_r, pose.socket.p); pose.q[B.socket_ball] = qm(pose.q[B.hand_r], pose.socket.q); }
  else { pose.place(B.socket_ball); pose.q[B.socket_ball] = pose.q[B.hand_r]; }
}

// ---- three.js output. The root object sits at `root`, turned by
// yaw + PI/2 about z, scaled by k, with a child tilted +PI/2 about x
// (the layout characters.js uses).
export function toLocal(pose, out = { rot: new Float32Array(NB * 4), pelvis: [0, 0, 0], socket: [0, 0, 0], x: 0, y: 0, yaw: 0 }, root = pose.root) {
  out.x = root[0]; out.y = root[1]; out.yaw = pose.yaw;
  const base = upright(pose.yaw), ib = qi(base);
  out.rot.set([0, 0, 0, 1], 0);
  for (let i = 1; i < NB; i++) out.rot.set(qm(i === 1 ? ib : qi(pose.q[BONES[i].parent]), pose.q[i]), i * 4);
  out.pelvis = mul(qrot(ib, sub(pose.p[1], [out.x, out.y, 0])), 1 / pose.k);
  out.socket = mul(qrot(qi(pose.q[B.hand_r]), sub(pose.p[B.socket_ball], pose.p[B.hand_r])), 1 / pose.k);
  return out;
}
export function fromLocal(pose, L, root = [0, 0, 0], yaw = 0) {
  pose.root = [root[0], root[1], 0]; pose.yaw = yaw;
  pose.p[0] = pose.root.slice(); pose.q[0] = upright(yaw);
  for (let i = 1; i < NB; i++) {
    const par = BONES[i].parent;
    const q = L.rot[i * 4 + 3] !== undefined && L.rot.length === NB * 4 ? [L.rot[i * 4], L.rot[i * 4 + 1], L.rot[i * 4 + 2], L.rot[i * 4 + 3]] : L.rot[i];
    pose.q[i] = qm(pose.q[par], q);
    if (i === 1) pose.p[1] = pose.at(0, L.pelvis);
    else if (i === B.socket_ball) pose.p[i] = pose.at(par, L.socket);
    else pose.place(i);
  }
  return pose;
}

// ---- Clips from animations.glb (as parsed by gltf.js).
export function makeClip(c) {
  const rot = [], mov = [];
  for (const t of c.tracks) if (B[t.bone] !== undefined) (t.path === "rotation" ? rot : mov)[B[t.bone]] = t;
  return { ...c, rot, mov };
}
function sampleTrack(t, time, n) {
  const T = t.times; let lo = 0, hi = T.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= time) lo = m; else hi = m; }
  const f = hi > lo ? clamp((time - T[lo]) / (T[hi] - T[lo]), 0, 1) : 0;
  const a = Array.from(t.values.subarray(lo * n, lo * n + n)), b = Array.from(t.values.subarray(hi * n, hi * n + n));
  return n === 4 ? slerp(a, b, f) : mix(a, b, f);
}
export function sampleClip(c, time) {
  time = c.loop ? ((time % c.duration) + c.duration) % c.duration : clamp(time, 0, c.duration);
  return {
    rot: BONES.map((_, i) => (c.rot[i] ? sampleTrack(c.rot[i], time, 4) : [0, 0, 0, 1])),
    pelvis: c.mov[1] ? sampleTrack(c.mov[1], time, 3) : BONES[1].at.slice(),
    socket: c.mov[B.socket_ball] ? sampleTrack(c.mov[B.socket_ball], time, 3) : BONES[B.socket_ball].at.slice(),
  };
}
export function clipPose(pose, c, time, root, yaw) { return fromLocal(pose, sampleClip(c, time), root, yaw); }
