// Fits the baked locomotion to a skeleton with other proportions or another
// bind pose. The shared rig gets the library back untouched.
import { B, BONES, NB, PARENT, createSkeleton } from "./skeleton.js";
import { STRIDE, groupClips } from "./locomotion/library.js";
import { get3, get4, put4, dot, norm, ID, qi, qm, qv, between } from "./vec.js";
import { v4, get4To, qmTo } from "./scratch.js";

const tq = v4();

// The child each bone points at.
const NEXT = { upperarm_l: "lowerarm_l", lowerarm_l: "hand_l", upperarm_r: "lowerarm_r", lowerarm_r: "hand_r", thigh_l: "calf_l", calf_l: "foot_l", thigh_r: "calf_r", calf_r: "foot_r" };

const legs = (r) => r.legs[0].reach + r.legs[0].ankleH;

// Carries single poses between the skeleton resting as `src` and `sk`, or
// null when the two agree. Other leg lengths are met by drawing `src` k
// times larger.
export function poseFit(src, sk) {
  if (src.every((v, i) => i >= 81 || Math.abs(v - sk.rest[i]) <= 2e-3)) return null;
  const from = createSkeleton(src), { C, pre } = turns(src, sk, from), back = C.map(qi), front = pre.map(qi);
  const live = [];
  for (let i = 1; i < NB; i++) if (Math.abs(C[i][3]) < 0.99999 || Math.abs(pre[i][3]) < 0.99999) live.push(i);
  const swap = (a, b) => (q) => { for (const i of live) put4(q, i * 4, qmTo(tq, a[i], qmTo(tq, get4To(tq, q, i * 4), b[i]))); };
  return { k: legs(sk.rig) / legs(from.rig), into: swap(pre, C), out: swap(front, back), socketIn: (v) => qv(pre[27], v), socketOut: (v) => qv(front[27], v) };
}

function turns(src, sk, from) {
  const dst = sk.rest;
  // C[i] takes this skeleton's bone to the direction the library's had.
  const C = BONES.map((n, i) => {
    const c = NEXT[n];
    if (!c) return ID;
    const a = norm(get3(dst, B[c] * 3)), b = norm(get3(src, B[c] * 3));
    return dot(a, b) > 0.9995 ? ID : between(a, b);
  });
  sk.sides.forEach((s, i) => {
    // Hands by their finger and palm directions.
    C[s.hand] = qm(qi(from.sides[i].invHand), s.invHand);
  });
  return { C, pre: C.map((_, i) => (i === 0 ? ID : qi(C[PARENT[i]]))) };
}

// `regroup: false` leaves out the gait sets, for clips outside locomotion.
export function fitLibrary(lib, sk, regroup = true) {
  const src = lib.rig.rest, dst = sk.rest;
  let same = true;
  for (let i = 0; i < src.length; i++) if (Math.abs(src[i] - dst[i]) > 2e-3) { same = false; break; }
  if (same) return lib;
  const { C, pre } = turns(src, sk, createSkeleton(src));
  const live = [];
  for (let i = 1; i < 27; i++) if (Math.abs(C[i][3]) < 0.99999 || Math.abs(pre[i][3]) < 0.99999) live.push(i);
  let Q = lib.Q;
  if (live.length) {
    Q = Float32Array.from(lib.Q);
    for (let f = 0; f < lib.N; f++) for (const i of live) { const o = (f * NB + i) * 4; Q.set(qm(pre[i], qm(Q.subarray(o, o + 4), C[i])), o); }
  }
  const k = legs(sk.rig) / legs(lib.rig);
  let X = lib.X, clips = lib.clips, byName = lib.byName;
  if (Math.abs(k - 1) > 0.005) {
    X = Float32Array.from(lib.X);
    for (let f = 0; f < lib.N; f++) for (const c of [0, 1, 2, 5, 6, 8, 9]) X[f * STRIDE + c] *= k;
    clips = lib.clips.map((c) => ({ ...c, speed: c.speed && c.speed * k, vin: c.vin && c.vin * k, phases: undefined }));
    byName = Object.fromEntries(clips.map((c) => [c.name, c]));
  }
  const out = { Q, X, N: lib.N, rig: sk.rig, clips, byName, sources: lib.sources, turn: live.length ? pre[27] : ID };
  if (regroup) out.sets = groupClips(out);
  return out;
}
