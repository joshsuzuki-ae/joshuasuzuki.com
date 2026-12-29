// What stands around the field, so cameras stay out of it and do not look
// through it. Things are upright cylinders: { x, y, r, h }.

const MARGIN = 1.3; // yards of air between a lens and anything standing
const OVER = 1.6;   // the same, above it

export function createClearance(list = []) {
  const things = list.filter((o) => o.h > 0.6);
  let top = 0;
  for (const o of things) top = Math.max(top, o.h + OVER);

  return {
    things,
    // Lowest height that clears whatever stands at (x, y). It falls away
    // outside each thing, so a moving eye glides over without a jump.
    floorAt(x, y) {
      let z = 0;
      for (const o of things) {
        const dx = x - o.x, dy = y - o.y, reach = o.r + MARGIN;
        if (Math.abs(dx) > reach + 8 || Math.abs(dy) > reach + 8) continue;
        const d = Math.max(0, Math.hypot(dx, dy) - reach);
        z = Math.max(z, o.h + OVER - d * 0.8);
      }
      return z;
    },
    // 0 when the line from the eye to a point is clear, up to 1 when
    // something stands squarely in it.
    blocks(ex, ey, ez, x, y, z) {
      if (ez > top && z > top) return 0;
      const dx = x - ex, dy = y - ey, len2 = dx * dx + dy * dy;
      if (len2 < 1e-6) return 0;
      // Only the part of the line low enough to hit anything.
      let worst = 0;
      for (const o of things) {
        const t = ((o.x - ex) * dx + (o.y - ey) * dy) / len2;
        if (t < 0 || t > 1) continue;
        const ox = ex + dx * t - o.x, oy = ey + dy * t - o.y, r = o.r + 0.25, off = Math.hypot(ox, oy);
        if (off > r) continue;
        const over = (ez + (z - ez) * t - o.h) / 0.4;
        if (over > 1) continue;
        worst = Math.max(worst, Math.min(1, (1 - off / r) * 2) * Math.min(1, 1 - over));
        if (worst >= 1) break;
      }
      return worst;
    },
  };
}
