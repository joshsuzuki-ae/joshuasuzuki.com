// Room between a second blocker's trunk and helmet and those around him.
import { SHAPES, overlapNow } from "../../body.js";
import { hypot3 } from "../../../../../js/gameday/hypot.js";

const VOL = {};
for (const [b, S] of Object.entries(SHAPES)) {
  const big = b === "lineman";
  VOL[b] = [...S.slice(0, 4).map((c) => ({ bone: c.bone, a: c.a, b: c.b, r: c.r - (big ? 0.02 : 0) })),
    { bone: 4, a: [-0.1, 0.37, 0.08], b: [0.1, 0.37, 0.08], r: big ? 0.14 : 0.12 },
    { bone: 6, a: [0, 0.06, 0.0], b: [0, 0.01, 0.09], r: 0.155 }];
}
const caps = () => VOL.lineman.map(() => ({ a: [0, 0, 0], b: [0, 0, 0], r: 0 }));
const VA = caps(), VB = caps();
function vol(o, P) {
  const V = VOL[P.build];
  for (let i = 0; i < 6; i++) { P.atTo(o[i].a, V[i].bone, V[i].a); P.atTo(o[i].b, V[i].bone, V[i].b); o[i].r = V[i].r * P.k; }
  return o;
}

// How far B must move along (fx, fy) to clear A, keeping `tm` between
// trunks and `hm` about helmets. Negative when there is room to spare.
export function crowding(A, B, fx, fy, tm, hm) {
  vol(VA, A); vol(VB, B);
  let need = -1;
  for (let i = 0; i < 6; i++) for (let j = 0; j < 6; j++) {
    const x = VA[i], y = VB[j], R = x.r + y.r + (i === 5 || j === 5 ? hm : tm), o = overlapNow(x, y);
    if (R - o.l < -0.4) continue;
    const dx = o.q[0] - o.p[0], dy = o.q[1] - o.p[1], al = dx * fx + dy * fy, off = hypot3(dx - fx * al, dy - fy * al, o.q[2] - o.p[2]);
    if (off < R) need = Math.max(need, Math.sqrt(R * R - off * off) - al);
  }
  return need;
}

// Moves point `p` out to `r` off O's trunk and helmet, in place.
export function outside(O, p, r) {
  vol(VA, O);
  for (let it = 0; it < 2; it++) for (let i = 1; i < 6; i++) {
    const c = VA[i], ax = c.b[0] - c.a[0], ay = c.b[1] - c.a[1], az = c.b[2] - c.a[2], L = ax * ax + ay * ay + az * az;
    let t = L > 1e-9 ? ((p[0] - c.a[0]) * ax + (p[1] - c.a[1]) * ay + (p[2] - c.a[2]) * az) / L : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = c.a[0] + ax * t, qy = c.a[1] + ay * t, qz = c.a[2] + az * t;
    const dx = p[0] - qx, dy = p[1] - qy, dz = p[2] - qz, d = hypot3(dx, dy, dz), R = c.r + r;
    if (d < R && d > 1e-5) { p[0] = qx + (dx / d) * R; p[1] = qy + (dy / d) * R; p[2] = qz + (dz / d) * R; }
  }
  return p;
}

// The point of O's upper trunk surface nearest `p`, `r` off it, in place.
export function onto(O, p, r) {
  vol(VA, O);
  let best = 1e9, bx = p[0], by = p[1], bz = p[2];
  for (let i = 1; i < 5; i++) {
    const c = VA[i], ax = c.b[0] - c.a[0], ay = c.b[1] - c.a[1], az = c.b[2] - c.a[2], L = ax * ax + ay * ay + az * az;
    let t = L > 1e-9 ? ((p[0] - c.a[0]) * ax + (p[1] - c.a[1]) * ay + (p[2] - c.a[2]) * az) / L : 0;
    t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = c.a[0] + ax * t, qy = c.a[1] + ay * t, qz = c.a[2] + az * t;
    const dx = p[0] - qx, dy = p[1] - qy, dz = p[2] - qz, d = hypot3(dx, dy, dz) || 1e-5, R = c.r + r;
    if (d - R < best) { best = d - R; bx = qx + (dx / d) * R; by = qy + (dy / d) * R; bz = qz + (dz / d) * R; }
  }
  p[0] = bx; p[1] = by; p[2] = bz;
  return outside(O, p, r);
}
