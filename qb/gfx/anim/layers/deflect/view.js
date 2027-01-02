// How clear of his outline a hand stands from where the game watches a
// pass: the passer's eyes, and the high camera behind the offense.

// The ways those two look at a ball met at `pt`, thrown with `vel`.
export function viewsOf(pt, vel, middle) {
  const n = Math.hypot(vel[0], vel[1]) || 1;
  const hx = (pt[0] - middle) * 0.15, hn = Math.hypot(hx, 24, 14.5);
  return [[vel[0] / n, vel[1] / n, 0], [hx / hn, 24 / hn, -14.5 / hn]];
}

// Room between a hand at `p` and the outline of a body seen along `v`,
// all in the chest frame from between the shoulders. `H` is the helmet's
// middle.
export function clearOf(p, v, H, z) {
  const rn = Math.hypot(v[0], v[2]) || 1, rx = v[2] / rn, rz = -v[0] / rn;
  // up = right x v
  const ux = -rz * v[1], uy = rz * v[0] - rx * v[2], uz = rx * v[1];
  const px = p[0] * rx + p[2] * rz, py = p[0] * ux + p[1] * uy + p[2] * uz;
  let gap = Math.hypot(px - (H[0] * rx + H[2] * rz), py - (H[0] * ux + H[1] * uy + H[2] * uz)) - z.head;
  // The trunk: from the hips to the shoulders, wider across them.
  const tr = 0.17, wide = Math.max(0, z.wide - tr);
  for (let s = -1; s <= 1; s++) {
    const ax = s * wide * rx, ay = s * wide * ux - 0.6 * uy, by = s * wide * ux - 0.05 * uy;
    const t = Math.max(0, Math.min(1, (py - ay) / (by - ay || 1e-6)));
    gap = Math.min(gap, Math.hypot(px - ax, py - (ay + (by - ay) * t)) - tr);
  }
  return gap;
}
