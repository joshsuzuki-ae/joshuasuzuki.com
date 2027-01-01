// The height of a man's hips while one free gait crosses into another on
// the measured bodies (state.physics === 2). Part way across, the points of
// a leg come out closer together than a thigh and a shin are long, and
// setting the rebuilt legs on the ground would lift his whole body. His
// hips go straight from one gait's height to the other's instead, and his
// knees bend to keep his feet where they were.

import { DIM } from "./rig.js";

// Indices of the points in a take (captured.js): the pelvis and the hips,
// each followed by its knee and ankle.
const PELVIS = 0;
const HIPS = [6, 10];

const free = (key) => key.startsWith("free:");

// Whether a cross from one take to another is held level.
export const levelCross = (state, from, to) => state.physics === 2 && free(from) && free(to);

// How far placing the take `P` raises him to set his feet on the ground.
function liftOf(P) {
  let low = Infinity;
  let was = Infinity;
  for (const hip of HIPS) {
    let z = P[PELVIS * 3 + 2] - 0.02;
    for (let i = hip * 3; i < hip * 3 + 6; i += 3) {
      const x = P[i + 3] - P[i], y = P[i + 4] - P[i + 1], w = P[i + 5] - P[i + 2];
      z += (w / (Math.sqrt(x * x + y * y + w * w) || 1)) * (i === hip * 3 ? DIM.thigh : DIM.shin);
    }
    low = Math.min(low, z);
    was = Math.min(was, P[hip * 3 + 8]);
  }
  return Math.max(was, 0.05) - low;
}

// A cross starting from the take `P`, or from `held` part way through one.
export function startCross(P, held) {
  const from = held ? held.lift : liftOf(P);
  return { from, lift: from };
}

// `J`, placed from the crossed take `out`, `s` of the way to the take `to`.
// `jointed` finds the knee between a hip and an ankle.
export function holdCross(C, J, out, to, s, jointed) {
  const own = liftOf(out);
  C.lift = Math.min(own, C.from + (liftOf(to) - C.from) * s);
  const k = J.k;
  const d = (C.lift - own) * k;
  if (d > -1e-5) return;
  const floor = 0.03 * k;
  const lower = (a) => { a[2] = Math.max(floor, a[2] + d); };
  for (const a of [J.pelvis, J.chest, J.neck, J.head]) lower(a);
  for (const A of J.arms) { lower(A.sh); lower(A.elbow); lower(A.hand); }
  for (const L of J.legs) {
    lower(L.hip);
    const [knee, got] = jointed(L.hip, L.ankle, L.knee, DIM.thigh * k, DIM.shin * k);
    L.toe = [L.toe[0] + got[0] - L.ankle[0], L.toe[1] + got[1] - L.ankle[1], Math.max(floor, L.toe[2] + got[2] - L.ankle[2])];
    L.knee = knee;
    L.ankle = got;
  }
}
