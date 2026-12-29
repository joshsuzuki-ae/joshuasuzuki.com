// Where the guide's card goes: clear of whatever the HUD is showing now.
// Rects are { left, top, right, bottom } in stage pixels.

const area = (a, b) => Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left)) * Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
const grow = (r, d) => ({ left: r.left - d, top: r.top - d, right: r.right + d, bottom: r.bottom + d });
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// The part of the picture the players are in, roughly, before any are marked.
export function fieldZone(w, h, cam = "helmet", scene = "pre") {
  if (scene === "post") return { left: w * 0.3, right: w * 0.7, top: h * 0.3, bottom: h * 0.72 };
  if (cam === "sky") return { left: w * 0.18, right: w * 0.82, top: h * 0.3, bottom: h * 0.72 };
  if (w < h) return { left: 0, right: w, top: h * 0.33, bottom: h * 0.62 };
  return { left: 0, right: w, top: h * 0.3, bottom: h * 0.68 };
}

// scene: "pre" | "live" | "post". hard: HUD rects. soft: receivers.
// near: a rect to sit beside. keep: the anchor held so far ({ x, y, up }).
// Returns { left, top, anchor: { x, y, up }, clear }.
export function placeCard({ w, h, cw, ch, hard = [], soft = [], near = null, keep = null, scene = "pre", cam = "helmet", edge = 12, gap = 10 }) {
  const minX = edge;
  const maxX = Math.max(edge, w - edge - cw);
  const minY = edge;
  const maxY = Math.max(edge, h - edge - ch);
  const walls = hard.map((r) => grow(r, gap - 1));
  const zone = fieldZone(w, h, cam, scene);
  const own = Math.max(1, cw * ch);
  const tall = w < h;

  // Where it would like to be.
  let wantX = (w - cw) / 2;
  let wantY = maxY;
  let up = true;
  if (scene === "post" && near) {
    wantX = clamp(near.left, minX, maxX);
    wantY = clamp(near.top - gap - ch, minY, maxY);
    if (tall) wantX = (w - cw) / 2;
  } else if (scene === "live" && cam === "sky" && !keep) {
    wantY = maxY;
  } else if (tall && scene === "pre") {
    // An upright phone has open sky over the field.
    wantY = minY;
    up = false;
  }

  const cost = (x, y) => {
    const r = { left: x, top: y, right: x + cw, bottom: y + ch };
    let hit = 0;
    for (const o of walls) hit += area(r, o);
    let c = hit > 0 ? 1000 + (hit / own) * 1000 : 0;
    for (const o of soft) c += (area(r, o) / Math.max(1, (o.right - o.left) * (o.bottom - o.top))) * 60;
    c += (area(r, zone) / own) * (scene === "post" ? 25 : 40);
    c += (Math.abs(x - wantX) / w) * 30 + (Math.abs(y - wantY) / h) * 40;
    return c;
  };

  const xs = new Set([minX, maxX, (w - cw) / 2, wantX]);
  const ys = new Set([minY, maxY, wantY]);
  for (const o of hard) {
    xs.add(clamp(o.right + gap, minX, maxX));
    xs.add(clamp(o.left - gap - cw, minX, maxX));
    xs.add(clamp(o.left, minX, maxX));
    xs.add(clamp(o.right - cw, minX, maxX));
    xs.add(clamp((o.left + o.right - cw) / 2, minX, maxX));
    ys.add(clamp(o.bottom + gap, minY, maxY));
    ys.add(clamp(o.top - gap - ch, minY, maxY));
  }
  const fromAnchor = (a) => ({ x: clamp(a.x - cw / 2, minX, maxX), y: clamp(a.up ? a.y - ch : a.y, minY, maxY) });
  let best = null;
  const tryAt = (x, y, bonus = 0) => {
    const c = cost(x, y) - bonus;
    if (!best || c < best.c) best = { x, y, c };
  };
  if (keep) {
    const k = fromAnchor(keep);
    const c = cost(k.x, k.y);
    // In play the prompt holds still unless something lands on it.
    if (c < 1000 && (scene === "live" || c < 30)) {
      const r = { left: k.x, top: k.y, right: k.x + cw, bottom: k.y + ch };
      if (!soft.some((o) => area(r, o) > 0)) return { left: k.x, top: k.y, anchor: keep, clear: true };
    }
    tryAt(k.x, k.y, 12);
  }
  for (const x of xs) for (const y of ys) tryAt(x, y);
  const bottomSide = up || best.y + ch / 2 > h / 2;
  const anchor = { x: best.x + cw / 2, y: bottomSide ? best.y + ch : best.y, up: bottomSide };
  return { left: best.x, top: best.y, anchor, clear: best.c < 980 };
}
