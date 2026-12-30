// Where a floating piece around play may go. No DOM.

const hits = (a, b, gap = 0) => a.left < b.right + gap && a.right > b.left - gap && a.top < b.bottom + gap && a.bottom > b.top - gap;
export const overlaps = hits;

// The widest free stretch of a horizontal band.
export function freeSpan(obstacles, top, bottom, left, right, gap = 8) {
  const cuts = obstacles.filter((o) => o.top < bottom + gap && o.bottom > top - gap).map((o) => [o.left - gap, o.right + gap]).sort((a, b) => a[0] - b[0]);
  let best = null;
  let at = left;
  const take = (a, b) => {
    if (b > a && (!best || b - a > best.right - best.left)) best = { left: a, right: b };
  };
  for (const [a, b] of cuts) {
    take(at, Math.min(a, right));
    at = Math.max(at, b);
  }
  take(at, right);
  return best;
}

// Where a floating piece of size w×h goes: as near (cx, y) as it can without
// covering anything. `dir` 1 searches downward, -1 upward. Returns { left, top, fits }.
export function findSpot({ w, h, cx, y, dir = 1, bounds, obstacles, gap = 8, reach = Infinity }) {
  const clampX = (x) => Math.max(bounds.left, Math.min(bounds.right - w, x));
  const clampY = (v) => Math.max(bounds.top, Math.min(bounds.bottom - h, v));
  const x0 = clampX(cx - w / 2);
  const y0 = clampY(y);
  const free = (x, v) => !obstacles.some((o) => hits({ left: x, top: v, right: x + w, bottom: v + h }, o, gap - 0.5));
  if (free(x0, y0)) return { left: x0, top: y0, fits: true };
  const ys = new Set([y0]);
  const xs = new Set([x0]);
  for (const o of obstacles) {
    ys.add(clampY(o.bottom + gap));
    ys.add(clampY(o.top - gap - h));
    xs.add(clampX(o.right + gap));
    xs.add(clampX(o.left - gap - w));
  }
  let best = null;
  let cost = Infinity;
  for (const v of ys) {
    const dy = (v - y0) * dir;
    if (Math.abs(dy) > reach) continue;
    for (const x of xs) {
      // Moving against the preferred direction or sideways costs more.
      const c = (dy >= 0 ? dy : -dy * 2.5) + Math.abs(x - x0) * 0.8;
      if (c < cost && free(x, v)) {
        cost = c;
        best = { left: x, top: v, fits: true };
      }
    }
  }
  return best || { left: x0, top: y0, fits: false };
}
