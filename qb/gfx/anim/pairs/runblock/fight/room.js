// Room between the two bodies of a run block: how far apart their trunks
// and helmets are, and where a hand can hold on.
import { SHAPES } from "../../body.js";
import { SIDES } from "../../rig.js";
import { v3, set3, segSegTo, qrotTo, normTo } from "../../scratch.js";

const ST = [0.5, 0.5], o3 = v3(), d3 = v3();

export function createRoom(A, B) {
  const caps = (P) => SHAPES[P.build].slice(0, 5).map((c) => ({ c, a: v3(), b: v3(), r: c.r * P.k }));
  return { P: [A, B], X: caps(A), Y: caps(B), trunk: 0, head: 0, hx: 0, hy: 0, hz: 0, tx: 0, ty: 0 };
}
function fill(P, C) {
  for (let i = 0; i < 5; i++) { const o = C[i]; P.atTo(o.a, o.c.bone, o.c.a); P.atTo(o.b, o.c.bone2, o.c.b); }
}
// Surface gap between two capsules; leaves the vector from x to y in d3.
function gapOf(x, y) {
  segSegTo(ST, x.a, x.b, y.a, y.b);
  const s = ST[0], t = ST[1];
  for (let i = 0; i < 3; i++) d3[i] = y.a[i] + (y.b[i] - y.a[i]) * t - x.a[i] - (x.b[i] - x.a[i]) * s;
  return Math.sqrt(d3[0] * d3[0] + d3[1] * d3[1] + d3[2] * d3[2]) - x.r - y.r;
}
// `trunk`: gap between the trunks. `head`: the least gap a helmet has to
// the other man's helmet or trunk, with the way from A to B in hx, hy, hz.
export function measure(R) {
  const X = R.X, Y = R.Y;
  fill(R.P[0], X); fill(R.P[1], Y);
  let trunk = 9, head = 9;
  for (let i = 0; i < 5; i++) for (let j = 0; j < 5; j++) {
    const g = gapOf(X[i], Y[j]);
    if (i < 4 && j < 4) { if (g < trunk) { trunk = g; R.tx = d3[0]; R.ty = d3[1]; } }
    else if (g < head) { head = g; R.hx = d3[0]; R.hy = d3[1]; R.hz = d3[2]; }
  }
  R.trunk = trunk; R.head = head;
  return R;
}

// A point on the true surface of P's trunk at rest height `h` (1.3 belly
// .. 1.68 pads), `ang` round from his front toward his left, `lift` off
// it. Writes the point to `p` and the outward normal to `n`.
const HS = [1.13, 1.3, 1.5, 1.68], pa = v3(), na = v3(), pb = v3(), nb = v3();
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
  const S = SHAPES[P.build];
  HS[1] = S[1].a[1] + 1.311;
  let i = 1; while (i < 2 && h > HS[i + 1]) i++;
  let t = (h - HS[i]) / (HS[i + 1] - HS[i]); t = t < 0 ? 0 : t > 1 ? 1 : t;
  const cx = Math.sin(ang), cz = Math.cos(ang);
  onCap(P, S[i], lift, h - HS[i], cx, cz, pa, na);
  onCap(P, S[i + 1], lift, h - HS[i + 1], cx, cz, pb, nb);
  for (let k = 0; k < 3; k++) { p[k] = pa[k] + (pb[k] - pa[k]) * t; n[k] = na[k] + (nb[k] - na[k]) * t; }
  normTo(n, n);
  return p;
}
// A point over the top of P's pad on side `i`, `out` 0 (by the neck) .. 1
// (over the shoulder), `fore` toward his front.
export function topAt(P, i, out, fore, lift, p, n) {
  const c = SHAPES[P.build][3], sg = SIDES[i].sg, r = c.r;
  const up = 0.92 - 0.5 * out, side = 0.15 + 0.75 * out;
  normTo(o3, set3(o3, sg * side, up, fore));
  qrotTo(n, P.q[4], o3);
  const x = sg * c.b[0] * (0.55 + 0.45 * out) + o3[0] * r, y = c.a[1] + o3[1] * r, z = c.a[2] + o3[2] * r;
  P.atTo(p, 4, set3(o3, x, y, z));
  p[0] += n[0] * lift; p[1] += n[1] * lift; p[2] += n[2] * lift;
  return p;
}
