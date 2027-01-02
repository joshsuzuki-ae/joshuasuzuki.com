// Room between the two bodies of a run block: how far apart their trunks
// and helmets are, and where a hand can hold on.
import { SIDES } from "../../rig.js";
import { v3, set3, segSegTo, qrotTo, normTo } from "../../scratch.js";

const ST = [0.5, 0.5], o3 = v3(), d3 = v3();

// Capsules fitted to the drawn mesh, whose pads stand further forward and
// wider than those of body.js. [bone, height, half width, centre, radius]
const REST = { 1: [1.135, 0], 3: [1.311, -0.027], 4: [1.383, -0.036] };
const fit = (rows) => [
  ...rows.map(([bone, y, half, zc, r]) => { const h = Math.max(0.01, half - r), o = REST[bone]; return { bone, y, a: [-h, y - o[0], zc - o[1]], b: [h, y - o[0], zc - o[1]], r }; }),
  { bone: 6, y: 1.94, a: [0, 0.04, 0.02], b: [0, 0.02, 0.08], r: 0.135 },
];
const SLIM = fit([[1, 1.16, 0.19, 0.03, 0.14], [3, 1.32, 0.19, 0.03, 0.14], [4, 1.5, 0.24, 0.05, 0.15], [4, 1.66, 0.36, 0.05, 0.12]]);
const SKIN = { receiver: SLIM, quarterback: SLIM, lineman: fit([[1, 1.17, 0.25, 0.07, 0.17], [3, 1.33, 0.26, 0.06, 0.18], [4, 1.5, 0.28, 0.08, 0.18], [4, 1.67, 0.4, 0.08, 0.15]]) };
const skinOf = (P) => SKIN[P.build] || SLIM;
// Half the width of his pads.
export const padsOf = (P) => { const c = skinOf(P)[3]; return (c.b[0] + c.r) * P.k; };

export function createRoom(A, B) {
  const caps = (P) => skinOf(P).map((c) => ({ c, a: v3(), b: v3(), r: c.r * P.k }));
  return { P: [A, B], X: caps(A), Y: caps(B), trunk: 0, head: 0, tx: 0, ty: 0, press: A.build === "lineman" && B.build === "lineman" ? 0.05 : 0.02 };
}
function fill(P, C) {
  for (let i = 0; i < 5; i++) { const o = C[i]; P.atTo(o.a, o.c.bone, o.c.a); P.atTo(o.b, o.c.bone, o.c.b); }
}
// Surface gap between two capsules; leaves the vector from x to y in d3.
function gapOf(x, y) {
  segSegTo(ST, x.a, x.b, y.a, y.b);
  const s = ST[0], t = ST[1];
  for (let i = 0; i < 3; i++) d3[i] = y.a[i] + (y.b[i] - y.a[i]) * t - x.a[i] - (x.b[i] - x.a[i]) * s;
  return Math.sqrt(d3[0] * d3[0] + d3[1] * d3[1] + d3[2] * d3[2]) - x.r - y.r;
}
// `trunk`: gap between the trunks, with the way from A to B in tx, ty.
// `head`: the least gap a helmet has to the other man's helmet or trunk.
// A helmet may press into the pads it rests on.
export function measure(R) {
  const X = R.X, Y = R.Y;
  fill(R.P[0], X); fill(R.P[1], Y);
  let trunk = 9, head = 9;
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
    const g = gapOf(X[i], Y[j]);
    if (i < 4 && j < 4) { if (g < trunk) { trunk = g; R.tx = d3[0]; R.ty = d3[1]; } }
    else { const h = i === j ? g - 0.02 : g + R.press; if (h < head) head = h; }
  }
  R.trunk = trunk; R.head = head;
  return R;
}

// A point on the surface of P's trunk at rest height `h` (1.3 belly ..
// 1.68 pads), `ang` round from his front toward his left, `lift` off it.
// Writes the point to `p` and the outward normal to `n`.
const pa = v3(), na = v3(), pb = v3(), nb = v3();
function onCap(P, c, lift, dh, cx, cz, p, n) {
  const half = c.b[0], r = c.r;
  // Round the ends of the capsule, so that the point stays on it.
  const ex = Math.abs(cx) * (half + r), sx = cx < 0 ? -1 : 1;
  let ux = cx * (half + r) / r * 0.8, uz = cz;
  const l = Math.sqrt(ux * ux + uz * uz) || 1; ux /= l; uz /= l;
  const along = Math.min(half, ex) * sx;
  set3(o3, along + ux * r, c.a[1] + dh, c.a[2] + uz * r);
  P.atTo(p, c.bone, o3);
  qrotTo(n, P.q[c.bone], set3(o3, ux, 0, uz));
  p[0] += n[0] * lift; p[1] += n[1] * lift; p[2] += n[2] * lift;
}
export function gripAt(P, h, ang, lift, p, n) {
  const S = skinOf(P);
  let i = 1; while (i < 2 && h > S[i + 1].y) i++;
  let t = (h - S[i].y) / (S[i + 1].y - S[i].y); t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = Math.sin(ang), cz = Math.cos(ang);
  onCap(P, S[i], lift, h - S[i].y, cx, cz, pa, na);
  onCap(P, S[i + 1], lift, h - S[i + 1].y, cx, cz, pb, nb);
  for (let k = 0; k < 3; k++) { p[k] = pa[k] + (pb[k] - pa[k]) * t; n[k] = na[k] + (nb[k] - na[k]) * t; }
  normTo(n, n);
  return p;
}
// A point over the top of P's pad on side `i`, `out` 0 (by the neck) .. 1
// (over the shoulder), `fore` toward his front.
export function topAt(P, i, out, fore, lift, p, n) {
  const c = skinOf(P)[3], sg = SIDES[i].sg, r = c.r;
  const up = 0.95 - 0.35 * out, side = 0.1 + 0.6 * out;
  normTo(o3, set3(o3, sg * side, up, fore));
  qrotTo(n, P.q[4], o3);
  const x = sg * c.b[0] * (0.5 + 0.5 * out) + o3[0] * r, y = c.a[1] + o3[1] * r, z = c.a[2] + o3[2] * r;
  P.atTo(p, 4, set3(o3, x, y, z));
  p[0] += n[0] * lift; p[1] += n[1] * lift; p[2] += n[2] * lift;
  return p;
}

// A hold on the outline of P's pads as seen from outside: on the end of
// the pads furthest along the ground direction (sx, sy). `u` 0..1 runs
// from the top of that end round to its side, `fore` toward P's front.
// The drawn pads reach a little past the capsule.
const e1 = v3(), e2 = v3(), Z = [0, 0, 1];
export function rimAt(P, sx, sy, u, fore, lift, p, n) {
  const c = skinOf(P)[3], r = (c.r + 0.025) * P.k;
  P.atTo(e1, 4, c.a); P.atTo(e2, 4, c.b);
  // Blended between the ends, so that the hold never jumps across.
  const d = ((e2[0] - e1[0]) * sx + (e2[1] - e1[1]) * sy) / (0.2 * P.k), w = d > 1 ? 1 : d < -1 ? 0 : 0.5 + 0.5 * d;
  const a = 0.3 + 1.4 * u, out = Math.sin(a), up = Math.cos(a);
  qrotTo(o3, P.q[4], Z);
  normTo(n, set3(n, sx * out + o3[0] * fore, sy * out + o3[1] * fore, up + o3[2] * fore));
  for (let k = 0; k < 3; k++) p[k] = e1[k] + (e2[k] - e1[k]) * w + n[k] * (r + lift);
  return p;
}
