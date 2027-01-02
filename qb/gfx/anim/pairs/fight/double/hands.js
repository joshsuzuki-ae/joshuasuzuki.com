// Where a second blocker's hands take hold of the rusher: the hand nearer
// the quarterback on the side of him that faces the quarterback, the other
// over the top of his pads, so that the hold shows from the helmet.
import { SIDES } from "../../rig.js";
import { SHAPES } from "../../body.js";
import * as T from "../../scratch.js";
import { len, clamp, smooth } from "../../math.js";
import { outside, onto } from "./room.js";

const DT = 1 / 60, UP = [0, 0, 1], SKIN = 0.02;

// Holds as directions out of the rusher's chest: [toward the helper, out
// to this hand's side, up, share taken on his near arm].
const NEAR = [
  [0.55, 0.85, 0.05, 0],
  [0.6, 0.75, 0.55, 0],
  [0.7, 0.75, -0.3, 0],
  [0.6, 0.8, 0.1, 0.8],
];
const FAR = [
  [0.55, 0.45, 0.9, 0],
  [0.7, 0.65, 0.55, 0],
  [0.35, 0.55, 1.0, 0],
];

export const createGrip = (S) => ({ S, i: 0, fit: NEAR[0], was: NEAR[0], u: 1, dur: 0.18,
  at: [0, 0, 0], n: [1, 0, 0], f: [0, 0, 1], pole: [0, 0, -1], rel: [0, 0, 0], v: [0, 0, 0], set: false });

export function regrip(g, near, dur = 0.18) {
  const L = near ? NEAR : FAR;
  g.was = g.fit; g.i = (g.i + 1) % L.length; g.fit = L[g.i];
  g.u = 0; g.dur = dur;
}
export function openGrip(g, near) { g.i = 0; g.fit = g.was = (near ? NEAR : FAR)[0]; g.u = 1; }

const A1 = { at: [0, 0, 0], n: [0, 0, 0] }, A2 = { at: [0, 0, 0], n: [0, 0, 0] };

// C: { O, cx, cy, cz, hx, hy (rusher to helper), ex, ey (rusher to eye), arm }
function hold(out, fit, C, near, lat, lift, slide) {
  const O = C.O, k = O.k;
  let dx = C.hx * fit[0] + lat[0] * (fit[1] + slide), dy = C.hy * fit[0] + lat[1] * (fit[1] + slide);
  if (near) { dx += C.ex * 0.35; dy += C.ey * 0.35; }
  const d = T.norm(T.vec(dx, dy, fit[2] + lift));
  const p = T.set3(out.at, C.cx + d[0] * 0.5 * k, C.cy + d[1] * 0.5 * k, C.cz + 0.04 * k + d[2] * 0.5 * k);
  onto(O, p, SKIN);
  if (fit[3] > 0) {
    const arm = SIDES[C.arm], r = SHAPES[O.build][5].r * k;
    const o = T.norm(T.vec(C.hx * 0.6 + C.ex, C.hy * 0.6 + C.ey, 0.4));
    const q = T.madd(T.mix(O.p[arm.arm.a], O.p[arm.arm.b], clamp(0.4 - lift, 0.2, 0.7)), o, r + 0.03);
    T.mixTo(p, p, q, fit[3]);
    outside(O, p, SKIN * 0.6);
  }
  T.mulTo(out.n, d, -1);
  return out;
}

// Fills g.at, g.n, g.f, g.pole for this step.
export function placeGrip(g, P, C, near, lift, slide, brace, flare) {
  T.rewind();
  const S = g.S, so = P.p[S.arm.a], k = P.k, O = C.O;
  const reach = (S.arm.lu + S.arm.ll) * k * 0.97 + 0.07;
  const fw = T.vec(-C.hx, -C.hy, 0), lat = T.vec(C.hy * S.sg, -C.hx * S.sg, 0);
  const up = lift * 2.5 + (near ? 0.2 * brace : 0.1 * brace);
  const B = hold(A2, g.fit, C, near, lat, up, slide);
  let at = T.vec(B.at[0], B.at[1], B.at[2]), n = T.vec(B.n[0], B.n[1], B.n[2]);
  if (g.u < 1) {
    g.u = Math.min(1, g.u + DT / g.dur);
    const A = hold(A1, g.was, C, near, lat, up, slide), e = smooth(g.u), s = Math.sin(Math.PI * g.u);
    // A short, sharp re-grip.
    at = T.madd(T.madd(T.madd(T.mix(A.at, B.at, e), n, 0.14 * s * k), fw, -0.08 * s * k), lat, 0.1 * s * k);
    n = T.norm(T.mix(A.n, B.n, e), B.n);
  }
  // Out of reach, the hand takes what is nearer on him.
  for (let i = 0; i < 2; i++) {
    const d = T.sub(at, so), l = len(d), most = reach * 0.88;
    if (l <= most) break;
    T.maddTo(at, so, d, most / l);
    onto(O, at, SKIN);
  }
  // Kept on its own side of him.
  const across = (at[0] - so[0]) * lat[0] + (at[1] - so[1]) * lat[1], least = -0.22 * k;
  if (across < least) { T.maddTo(at, at, lat, least - across); outside(O, at, SKIN); }
  // And in front of his chest.
  const cf = T.vec(Math.cos(P.yaw), Math.sin(P.yaw), 0), ahead = (at[0] - so[0]) * cf[0] + (at[1] - so[1]) * cf[1];
  if (ahead < 0.15 * k) T.maddTo(at, at, cf, 0.15 * k - ahead);
  at = T.add(so, T.clampLen(T.sub(at, so), reach));
  // Carried in the rusher's frame, so that a hold does not trail him.
  const rel = T.vec(at[0] - C.cx, at[1] - C.cy, at[2] - C.cz);
  if (!g.set) { T.set3(g.rel, rel[0], rel[1], rel[2]); g.v[0] = g.v[1] = g.v[2] = 0; g.set = true; }
  else {
    const w = g.u < 1 ? 45 : 30;
    for (let i = 0; i < 3; i++) for (let j = 0; j < 2; j++) { g.v[i] += ((rel[i] - g.rel[i]) * w * w - 2 * w * g.v[i]) * (DT / 2); g.rel[i] += g.v[i] * (DT / 2); }
  }
  T.clampLenTo(g.at, T.vec(C.cx + g.rel[0] - so[0], C.cy + g.rel[1] - so[1], C.cz + g.rel[2] - so[2]), reach);
  T.addTo(g.at, g.at, so);
  T.normTo(g.n, T.madd(n, fw, 0.35));
  T.normTo(g.f, near ? T.madd(T.madd(UP, fw, 0.6), lat, -0.2) : T.madd(T.madd(fw, UP, 0.35), lat, -0.25));
  T.normTo(g.pole, near ? T.madd(T.madd(T.vec(0, 0, -0.9), lat, 0.8 + flare), fw, -0.3) : T.madd(T.madd(T.vec(0, 0, -0.5), lat, 1.2 + flare), fw, -0.25));
  return g;
}
