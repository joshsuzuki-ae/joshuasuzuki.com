// A drawn way into the handoff where the simulation only sends the back
// straight at a mark beside and behind the quarterback. His simulated way
// is run ahead once on a copy, and the difference between that and the way
// a back really takes is kept as offsets on the clock.
import { moveDir, brake } from "../../../../js/sim/players.js";
import { clamp, lerp, smooth } from "../../locomotion/math.js";

const HZ = 60, DT = 1 / HZ;
const PACE = { gun: 4.2, pistol: 4.5, center: 5.6 };
const OPTS = { speed: 0, cruise: 7, drive: 1, brake: 1, turn: 1, free: true, planned: false };

// As sim/mesh.js brings him to the mark. Offsets from (ex, ey), or null.
export function foreseeMesh(s, mate, X) {
  const a = mate.attrs, v = s.clock && PACE[s.clock.kind];
  if (!a || a.body !== 2 || !v || !(X.T > 0.4 && X.T < 3)) return null;
  const B = { x: X.hx, y: X.hy, vx: 0, vy: 0, attrs: a, fatigue: 1, held: 1, faceTarget: null, facing: Math.PI / 2, kin: null };
  const mx = X.ex + X.mx, my = X.ey + X.my, n = Math.round(X.T * HZ);
  const xs = new Float64Array(n + 1), ys = new Float64Array(n + 1);
  xs[0] = B.x - X.ex; ys[0] = B.y - X.ey;
  let go = -1;
  for (let i = 1; i <= n; i++) {
    const t = i * DT, d = Math.hypot(mx - B.x, my - B.y), left = X.T - t, now = Math.hypot(B.vx, B.vy);
    if (t < 0.15 || (left > (2 * d) / v && now < 0.1)) brake(B, DT);
    else {
      if (go < 0) go = t;
      if (left <= 0.03 || d < 0.25) { OPTS.speed = v; moveDir(B, B.vx, B.vy + 0.5, 1, DT, OPTS); }
      else { OPTS.speed = clamp(now + ((2 * (d - now * left)) / (left * left)) * DT, 0.8, Math.max(v * 1.3, 6)); moveDir(B, mx - B.x, my - B.y, 1, DT, OPTS); }
    }
    B.x += B.vx * DT; B.y += B.vy * DT;
    xs[i] = B.x - X.ex; ys[i] = B.y - X.ey;
  }
  if (go < 0 || !Number.isFinite(xs[n] + ys[n]) || Math.hypot(xs[n] - X.mx, ys[n] - X.my) > 1) return null;
  return { xs, ys, n, go, vx: B.vx, vy: B.vy };
}

// The way he is drawn taking, for men drawn `k` times life size. `W`: where
// he meets the quarterback, in body yards. Returns offsets over the clock.
export function layApproach(X, W, k) {
  const P = X.fore, n = P.n, T = n * DT;
  const sx = P.xs[n], sy = P.ys[n];
  let dx = W.x * k - sx, dy = W.y * k - sy;
  const far = Math.hypot(dx, dy), most = 1.6 * Math.max(1, k);
  if (far > most) { dx *= most / far; dy *= most / far; }
  // The quarterback takes his share. Crossing, he holds his depth where
  // the simulation walks him up, and shades toward the run.
  let qx, qy;
  if (X.style === "cross") { qx = -dx * 0.3; qy = -clamp(dy * 0.55, -0.2, Math.max(0.2, X.ey - X.ay)); }
  else if (X.style === "side") { qx = -dx * 0.4; qy = -clamp(dy * 0.6, -0.2, Math.max(0.2, X.ey - X.ay)); }
  else { qx = -dx * 0.5; qy = -dy * 0.5; }
  const ex = sx + dx + qx, ey = sy + dy + qy;

  // A curve from his stance to that spot, arriving along X.dx, X.dy.
  const hx = P.xs[0], hy = P.ys[0], L = Math.hypot(ex - hx, ey - hy);
  const go = Math.max(0.12, Math.min(P.go, T - Math.max(0.55, (2 * L) / Math.max(X.v, 2.5))));
  const span = Math.max(0.3, T - go), v = Math.min(X.v, (2.6 * L) / span);
  let c1x = lerp(hx, ex, 0.35) - X.dx * L * 0.1, c1y = lerp(hy, ey, 0.35) - X.dy * L * 0.1;
  let c2x = ex - X.dx * L * 0.4, c2y = ey - X.dy * L * 0.4;
  if (X.style === "cross") {
    // Upfield first, then across in front of him.
    c1x = lerp(hx, ex, 0.15); c1y = lerp(hy, ey, 0.75);
    c2x = ex - X.dx * L * 0.35; c2y = ey - X.dy * L * 0.2;
  }
  const bez = (a, b, c, d, u) => { const w = 1 - u; return w * w * w * a + 3 * w * w * u * b + 3 * w * u * u * c + u * u * u * d; };
  // Arc length along it.
  const M = 24, arc = new Float64Array(M + 1);
  let px = hx, py = hy;
  for (let i = 1; i <= M; i++) { const x = bez(hx, c1x, c2x, ex, i / M), y = bez(hy, c1y, c2y, ey, i / M); arc[i] = arc[i - 1] + Math.hypot(x - px, y - py); px = x; py = y; }
  const total = Math.max(arc[M], 1e-3), r = clamp((v * span) / total, 0.8, 2.8);
  const bx = new Float64Array(n + 1), by = new Float64Array(n + 1);
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const u = clamp((i * DT - go) / span, 0, 1);
    // From rest to `v` at the end.
    const f = (3 - r) * u * u + (r - 2) * u * u * u, at = clamp(f, 0, 1) * total;
    while (j < M - 1 && arc[j + 1] < at) j++;
    const w = (j + clamp((at - arc[j]) / Math.max(1e-6, arc[j + 1] - arc[j]), 0, 1)) / M;
    bx[i] = bez(hx, c1x, c2x, ex, w) - P.xs[i]; by[i] = bez(hy, c1y, c2y, ey, w) - P.ys[i];
  }
  // How the offset is changing as he arrives.
  const i0 = Math.max(0, n - 3), h = (n - i0) * DT;
  return { k, n, bx, by, qx, qy, vx: (bx[n] - bx[i0]) / h, vy: (by[n] - by[i0]) / h };
}

// Offsets at `t`. `D`: when the ball was given, or Infinity.
export function approachAt(X, A, t, D, o) {
  const T = A.n * DT;
  const come = smooth(Math.max(0.05, Math.min(X.go, T - 0.7)), Math.min(T - 0.15, Math.max(X.top, T - 0.3)), t);
  const gone = D < Infinity ? 1 - smooth(D + 0.05, D + 1.1, t) : 1;
  o.qx = A.qx * come * gone; o.qy = A.qy * come * gone;
  if (t <= T) {
    const f = clamp(t * HZ, 0, A.n), i = Math.min(A.n - 1, Math.floor(f)), u = f - i;
    o.bx = lerp(A.bx[i], A.bx[i + 1], u); o.by = lerp(A.by[i], A.by[i + 1], u);
    return o;
  }
  // Carries on a moment the way he came, then finds his own path again.
  const e = t - T, tau = 0.18, carry = tau * (1 - Math.exp(-e / tau));
  const left = D < Infinity ? 1 - smooth(D + 0.12, D + (X.style === "cross" ? 1.3 : 1.0), t) : 1;
  o.bx = (A.bx[A.n] + A.vx * carry) * left; o.by = (A.by[A.n] + A.vy * carry) * left;
  return o;
}
