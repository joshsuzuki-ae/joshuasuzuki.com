// Room between bodies, for handovers and neighbours.
import { SHAPES, GIRTH, overlapNow } from "./body.js";
import { clamp, lerp } from "./math.js";
import { v3, set3, segSegTo } from "./scratch.js";
import { hypot2, hypot3 } from "../../../js/gameday/hypot.js";

const DT = 1 / 60;
const caps = () => [0, 1, 2, 3, 4].map(() => ({ a: v3(), b: v3(), r: 0.5 }));
const TX = caps(), TY = caps();
function trunk(P, out) {
  const S = SHAPES[P.build];
  for (let i = 0; i < 5; i++) {
    const c = S[i], o = out[i];
    P.atTo(o.a, c.bone, c.a); P.atTo(o.b, c.bone, c.b); o.r = (c.r - (i < 4 && P.build === "lineman" ? 0.03 : 0)) * P.k;
  }
  return out;
}

// Deepest overlap of two trunks and heads, and how far they must part
// along `F` (unit, flat, from A to B) to clear.
export function pressing(A, B, F, pad = 0) {
  if (hypot2(A.p[1][0] - B.p[1][0], A.p[1][1] - B.p[1][1]) > 2) return 0;
  const X = trunk(A, TX), Y = trunk(B, TY);
  let need = 0;
  for (const x of X) for (const y of Y) {
    const o = overlapNow(x, y), R = x.r + y.r + pad;
    if (o.depth < -0.25) continue;
    const dx = o.q[0] - o.p[0], dy = o.q[1] - o.p[1], dz = o.q[2] - o.p[2], al = dx * F[0] + dy * F[1];
    const off = hypot3(dx - F[0] * al, dy - F[1] * al, dz);
    if (off < R) need = Math.max(need, Math.sqrt(R * R - off * off) - al);
  }
  return need;
}

// Parts two bodies shown through a handover, easing the correction in
// and letting it go before the handover ends. `share` of it falls to A.
export function createParting({ most = 0.4, rate = 2.6, share = 0.5, pad = 0.02 } = {}) {
  let x = 0, y = 0, vx = 0, vy = 0, F = null;
  const api = {
    aim(dir) { F = dir; },
    apply(A, B, on) {
      if (!F) {
        const dx = (B.p[1][0] + B.p[4][0] - A.p[1][0] - A.p[4][0]) / 2, dy = (B.p[1][1] + B.p[4][1] - A.p[1][1] - A.p[4][1]) / 2, l = hypot2(dx, dy);
        if (l < 0.05) return;
        F = [dx / l, dy / l];
      }
      const d = on > 0 ? Math.min(most, pressing(A, B, F, pad)) * on : 0;
      const gx = F[0] * d, gy = F[1] * d, w = d > hypot2(x, y) ? 30 : 14;
      vx += ((gx - x) * w * w - 2 * w * vx) * DT; vy += ((gy - y) * w * w - 2 * w * vy) * DT;
      const sp = hypot2(vx, vy);
      if (sp > rate) { vx *= rate / sp; vy *= rate / sp; }
      x += vx * DT; y += vy * DT;
      // Never left over once the handover is done.
      const lim = most * on * 1.5, l = hypot2(x, y);
      if (l > lim) { const k = l > 1e-6 ? lim / l : 0; x *= k; y *= k; }
      if (Math.abs(x) + Math.abs(y) < 1e-4) return;
      A.shift([-x * share, -y * share, 0]); B.shift([x * (1 - share), y * (1 - share), 0]);
    },
  };
  return api;
}

// The stretch of ground a trunk and head cover: { a, b, r }.
const s1 = v3(), s2 = v3(), s3 = v3(), s4 = v3(), HEAD = [0, 0.04, 0.03], ST = [0.5, 0.5];
export function spanOf(P) {
  const G = GIRTH[P.build], z = (G.front - G.back) / 2, h = P.atTo(s1, 4, set3(s4, 0, 0.02, z)), c = P.atTo(s2, 6, HEAD), hip = P.atTo(s3, 1, set3(s4, 0, 0, z));
  return { a: [hip[0], hip[1], 0], b: [lerp(h[0], c[0], 0.6), lerp(h[1], c[1], 0.6), 0], r: (G.front + G.back) * 0.55 * P.k + 0.03 };
}
export const spotSpan = (x, y, r) => ({ a: [x, y, 0], b: [x, y, 0], r });

// How far span S lies inside span T, as the [x, y] that clears S.
export function shove(S, T, ox = 0, oy = 0, slack = 0) {
  const a = set3(s1, S.a[0] + ox, S.a[1] + oy, 0), b = set3(s2, S.b[0] + ox, S.b[1] + oy, 0);
  segSegTo(ST, a, b, T.a, T.b);
  const s = ST[0], t = ST[1];
  const px = lerp(a[0], b[0], s), py = lerp(a[1], b[1], s), qx = lerp(T.a[0], T.b[0], t), qy = lerp(T.a[1], T.b[1], t);
  let dx = px - qx, dy = py - qy, d = hypot2(dx, dy);
  const depth = S.r + T.r + slack - d;
  if (depth <= 0) return null;
  // Crossing spans part the way their middles lie.
  const mx = (a[0] + b[0] - T.a[0] - T.b[0]) / 2, my = (a[1] + b[1] - T.a[1] - T.b[1]) / 2, m = hypot2(mx, my) || 1;
  const k = clamp(d / 0.25, 0, 1);
  dx = (d > 1e-4 ? (dx / d) * k : 0) + ((mx / m) * (1 - k)); dy = (d > 1e-4 ? (dy / d) * k : 0) + ((my / m) * (1 - k));
  d = hypot2(dx, dy) || 1;
  return [(dx / d) * depth, (dy / d) * depth, depth];
}
