// Where the guide's card goes: one steady home for each part of a play,
// moved only as far as the HUD now on screen requires.
// Rects are { left, top, right, bottom } in stage pixels.

const area = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
const grow = (r, d) => ({ left: r.left - d, top: r.top - d, right: r.right + d, bottom: r.bottom + d });
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// The part of the picture the players are in, roughly.
export function fieldZone(w, h, cam = "helmet", scene = "pre") {
  if (scene === "post") return { left: w * 0.3, right: w * 0.7, top: h * 0.25, bottom: h * 0.75 };
  if (cam === "sky") return { left: w * 0.18, right: w * 0.82, top: h * 0.3, bottom: h * 0.72 };
  if (w < h) return { left: 0, right: w, top: h * 0.4, bottom: h * 0.62 };
  return { left: w * 0.2, right: w * 0.8, top: h * 0.36, bottom: h * 0.7 };
}

// scene: "pre" | "live" | "post". hard: HUD rects. soft: receivers.
// near: the result bar. keep: the anchor held so far. inset: the HUD's own
// margins. Returns { left, top, anchor: { x, y, ax, up }, clear }.
export function placeCard({ w, h, cw, ch, hard = [], soft = [], near = null, keep = null, scene = "pre", cam = "helmet", edge = 12, inset = null, gap = 10 }) {
  const m = inset || { left: edge, right: edge, top: edge, bottom: edge };
  const minX = m.left;
  const maxX = Math.max(minX, w - m.right - cw);
  const minY = m.top;
  const maxY = Math.max(minY, h - m.bottom - ch);
  const midX = clamp((w - cw) / 2, minX, maxX);
  const walls = hard.map((r) => grow(r, gap - 1));
  const zone = fieldZone(w, h, cam, scene);
  const own = Math.max(1, cw * ch);
  const tall = w < h;

  // Home: the corner across from the play card before the snap, under the
  // scoreboard on an upright phone, low and centered in play, beside the
  // grade afterwards.
  let wantX = maxX;
  let wantY = maxY;
  let ax = 1;
  let up = true;
  if (scene === "live") {
    wantX = midX;
    ax = 0.5;
  } else if (scene === "post") {
    ax = 0;
    wantX = minX;
    if (near) {
      const beside = !tall && near.left - gap - cw >= minX;
      if (!beside) {
        wantX = tall ? midX : clamp(near.left, minX, maxX);
        wantY = clamp(near.top - gap - ch, minY, maxY);
        if (tall) ax = 0.5;
      }
    }
  } else if (tall) {
    wantX = midX;
    wantY = minY;
    ax = 0.5;
    up = false;
  }

  const box = (x, y) => ({ left: x, top: y, right: x + cw, bottom: y + ch });
  const hitAt = (r) => {
    let hit = 0;
    for (const o of walls) hit += area(r, o);
    return hit;
  };
  const softAt = (r) => {
    let c = 0;
    for (const o of soft) c += (area(r, o) / Math.max(1, (o.right - o.left) * (o.bottom - o.top))) * 60;
    return c;
  };
  const cost = (x, y) => {
    const r = box(x, y);
    const hit = hitAt(r);
    let c = hit > 0 ? 1000 + (hit / own) * 1000 : 0;
    c += softAt(r);
    c += (area(r, zone) / own) * (scene === "post" ? 20 : 30);
    // Sliding along the edge it lives on is cheaper than leaving it.
    c += (Math.abs(x - wantX) / w) * (tall ? 30 : 24) + (Math.abs(y - wantY) / h) * (tall ? 30 : 45);
    return c;
  };
  const done = (x, y, clear, a = { x: x + cw * ax, y: up ? y + ch : y, ax, up }) => ({ left: x, top: y, anchor: a, clear });

  if (keep) {
    const x = clamp(keep.x - cw * (keep.ax ?? 0.5), minX, maxX);
    const y = clamp(keep.up ? keep.y - ch : keep.y, minY, maxY);
    const r = box(x, y);
    // Held still unless something lands on it.
    if (hitAt(r) === 0 && softAt(r) === 0) return done(x, y, true, keep);
  }

  const xs = new Set([wantX, minX, maxX, midX]);
  const ys = new Set([wantY, minY, maxY]);
  for (const o of hard) {
    xs.add(clamp(o.right + gap, minX, maxX));
    xs.add(clamp(o.left - gap - cw, minX, maxX));
    xs.add(clamp(o.left, minX, maxX));
    xs.add(clamp(o.right - cw, minX, maxX));
    ys.add(clamp(o.bottom + gap, minY, maxY));
    ys.add(clamp(o.top - gap - ch, minY, maxY));
  }
  for (const o of soft) {
    ys.add(clamp(o.bottom + gap, minY, maxY));
    ys.add(clamp(o.top - gap - ch, minY, maxY));
  }
  let best = null;
  for (const x of xs) {
    for (const y of ys) {
      const c = cost(x, y);
      if (!best || c < best.c - 1e-6) best = { x, y, c };
    }
  }
  return done(best.x, best.y, best.c < 1000);
}
