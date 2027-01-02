// The solid parts of a drawn body a ball can strike: helmet and trunk.
import { at, toWorld, P } from "../../skeleton.js";

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

export const createShape = () => ({ head: [0, 0, 0], hr: 0.15, lo: [0, 0, 0], hi: [0, 0, 0], tr: 0.2, lx: 1, ly: 0, wide: 0.1 });

// Fills o with m's helmet and trunk in world yards. The trunk is a
// flattened capsule from the hips to the shoulders: `wide` either side
// along (lx, ly), `tr` thick.
export function shapeOf(m, o = createShape()) {
  const { sk, fk, frame } = m, C = sk.chest, k = frame.k, mid = (C.front - C.back) / 2;
  const h = toWorld(frame, at(fk, 6, sk.head.mid));
  const top = sk.shoulder[1] - sk.chestAt[1];
  const hi = toWorld(frame, at(fk, 4, [0, top * 0.8, mid]));
  const lo = toWorld(frame, at(fk, 1, [0, 0, mid * 0.5]));
  const a = toWorld(frame, P(fk, 8)), b = toWorld(frame, P(fk, 18));
  const dx = a[0] - b[0], dy = a[1] - b[1], n = Math.hypot(dx, dy) || 1;
  for (let i = 0; i < 3; i++) { o.head[i] = h[i]; o.hi[i] = hi[i]; o.lo[i] = lo[i]; }
  o.hr = sk.head.radius * k;
  o.tr = ((C.front + C.back) / 2) * 0.95 * k;
  o.wide = Math.max(0, C.half * 1.05 * k - o.tr);
  o.lx = dx / n; o.ly = dy / n;
  return o;
}

const near = [0, 0, 0];
// Nearest point of the trunk's core to p.
function core(S, p) {
  const ax = S.hi[0] - S.lo[0], ay = S.hi[1] - S.lo[1], az = S.hi[2] - S.lo[2];
  const L = ax * ax + ay * ay + az * az || 1;
  const u = clamp(((p[0] - S.lo[0]) * ax + (p[1] - S.lo[1]) * ay + (p[2] - S.lo[2]) * az) / L, 0, 1);
  near[0] = S.lo[0] + ax * u; near[1] = S.lo[1] + ay * u; near[2] = S.lo[2] + az * u;
  const w = clamp((p[0] - near[0]) * S.lx + (p[1] - near[1]) * S.ly, -S.wide, S.wide);
  near[0] += S.lx * w; near[1] += S.ly * w;
  return near;
}

// Room between p and the surface of the body; negative inside it.
// `part`: "helmet", "body" or "" for either. Fills `out` with the way out.
export function gapTo(S, p, part = "", out = null) {
  let best = Infinity;
  if (part !== "body") {
    const dx = p[0] - S.head[0], dy = p[1] - S.head[1], dz = p[2] - S.head[2], n = Math.hypot(dx, dy, dz) || 1e-6;
    best = n - S.hr;
    if (out) { out[0] = dx / n; out[1] = dy / n; out[2] = dz / n; }
  }
  if (part !== "helmet") {
    const c = core(S, p), dx = p[0] - c[0], dy = p[1] - c[1], dz = p[2] - c[2], n = Math.hypot(dx, dy, dz) || 1e-6;
    if (n - S.tr < best) {
      best = n - S.tr;
      if (out) { out[0] = dx / n; out[1] = dy / n; out[2] = dz / n; }
    }
  }
  return best;
}

// Where a ball of radius r coming along `dir` toward p first meets that
// part of the body. A line that misses it is moved onto the nearest
// point of the surface.
export function strike(S, p, dir, r, part) {
  const back = 1.5 * (S.tr / 0.2), q = [0, 0, 0], n = [0, 0, 0];
  // Moved across onto the body first, no further than it takes to meet
  // it squarely enough, so a grazing line and a near miss agree.
  const mid = part === "helmet" ? S.head : core(S, p), c0 = [mid[0], mid[1], mid[2]];
  const ax = p[0] - c0[0], ay = p[1] - c0[1], az = p[2] - c0[2], on = ax * dir[0] + ay * dir[1] + az * dir[2];
  const side = [ax - dir[0] * on, ay - dir[1] * on, az - dir[2] * on], wide = Math.hypot(side[0], side[1], side[2]);
  const most = (part === "helmet" ? S.hr : S.tr) * 0.75 + r * 0.5;
  if (wide > most) { const k = (wide - most) / wide; p = [p[0] - side[0] * k, p[1] - side[1] * k, p[2] - side[2] * k]; }
  const steps = 48;
  let prev = back;
  for (let i = 0; i <= steps; i++) {
    const s = back - (back * 1.5 * i) / steps;
    for (let c = 0; c < 3; c++) q[c] = p[c] - dir[c] * s;
    if (gapTo(S, q, part) <= r) {
      let a = prev, b = s;
      for (let j = 0; j < 10; j++) {
        const m = (a + b) / 2;
        for (let c = 0; c < 3; c++) q[c] = p[c] - dir[c] * m;
        if (gapTo(S, q, part) <= r) b = m; else a = m;
      }
      return [p[0] - dir[0] * b, p[1] - dir[1] * b, p[2] - dir[2] * b];
    }
    prev = s;
  }
  // Missed: onto the surface, on the side the ball came from.
  const c = part === "helmet" ? S.head : core(S, p);
  const o = [c[0], c[1], c[2]];
  let d = [p[0] - o[0] - dir[0] * 0.5 * S.tr, p[1] - o[1] - dir[1] * 0.5 * S.tr, (p[2] - o[2]) * 0.5 - dir[2] * 0.5 * S.tr];
  const l = Math.hypot(d[0], d[1], d[2]) || 1;
  d = [d[0] / l, d[1] / l, d[2] / l];
  for (let i = 0; i < 3; i++) q[i] = o[i] + d[i] * (part === "helmet" ? S.hr : S.tr);
  const g = gapTo(S, q, part, n);
  return [q[0] + n[0] * (r - g), q[1] + n[1] * (r - g), q[2] + n[2] * (r - g)];
}
