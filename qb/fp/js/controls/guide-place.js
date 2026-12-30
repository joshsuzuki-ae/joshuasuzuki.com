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
  if (isShort(w, h)) return { left: 0, right: w, top: h * 0.42, bottom: h * 0.8 };
  return { left: w * 0.2, right: w * 0.8, top: h * 0.36, bottom: h * 0.7 };
}

// A phone on its side, where a tall card in a corner hides receivers.
export const isShort = (w, h) => h <= 520 && w > h;

// Where the hands hold the ball in the helmet view. It is framed in half
// picture heights, drawn in toward the middle on narrower screens and
// lifted on upright ones (qb/gfx/anim/layers/eyes). It takes in both
// hands and the way the ball goes with him on the run.
export function heldZone(w, h) {
  const ease = (a, b, x) => {
    const t = clamp((x - a) / (b - a), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const u = h / 2;
  const aspect = w / Math.max(1, h);
  const across = Math.min(1, (aspect / (16 / 9)) * (1.3 - 0.3 * ease(0.5, 1.7, aspect)));
  const lift = ease(0.95, 0.55, aspect);
  const cx = w / 2 + 0.32 * across * u;
  return { left: cx - (0.28 + 0.1 * across - 0.08 * lift) * u, right: cx + (0.56 - 0.26 * lift) * u, top: h * (0.82 - 0.07 * lift), bottom: h };
}

// How wide a cue `ch` tall may be on the bottom edge left of the held ball.
export function besideHeld({ w, h, ch, hard = [], inset, gap = 8 }) {
  const right = heldZone(w, h).left - gap;
  const top = h - inset.bottom - ch - gap;
  let left = inset.left;
  for (const r of hard) {
    if (r.bottom <= top || r.left >= right) continue;
    left = Math.max(left, r.right + gap);
  }
  return Math.max(0, Math.floor(right - left));
}

// The stretches a low, wide card may take on a short screen, best first:
// before the snap between the score and the clock, then under them; after
// the play across the top of the result bar. Each is { left, top, width, most }.
export function stripRooms({ w, h, hard = [], near = null, scene = "pre", inset, gap = 8, z = 1 }) {
  const L = inset.left;
  const R = w - inset.right;
  const tops = hard.filter((r) => r.top < h * 0.25 && r.bottom < h * 0.4);
  const under = tops.reduce((m, r) => Math.max(m, r.bottom), inset.top - gap) + gap;
  const lows = hard.filter((r) => r.top >= under - 1);
  const floor = (a, b, lim) => lows.reduce((m, r) => (r.right > a && r.left < b ? Math.min(m, r.top - gap) : m), lim);
  const out = [];
  if (scene === "post") {
    const a = near ? Math.max(L, near.left) : L;
    const b = near ? Math.min(R, near.right) : R;
    const bottom = near ? near.top - gap : h - inset.bottom;
    const above = hard.filter((r) => r !== near && r.top < bottom);
    const roof = (x0, x1) => above.reduce((m, r) => (r.right > x0 && r.left < x1 ? Math.max(m, r.bottom + gap) : m), inset.top);
    const room = (x0, x1) => {
      const width = Math.min(x1 - x0, 640 * z);
      const left = x1 - width;
      const top = roof(left, x1);
      out.push({ left, top, bottom, width, most: bottom - top, up: true });
    };
    room(a, b);
    // Beside a panel that hangs over one end of the bar.
    for (const r of above) {
      if (r.bottom < h * 0.25) continue;
      if (r.left - gap - a > b - (r.right + gap)) room(a, r.left - gap);
      else room(r.right + gap, b);
    }
    return out;
  }
  // The widest free stretch in the score's own row.
  const row = [...tops].sort((p, q) => p.left - q.left);
  let x = L;
  let span = null;
  for (const r of [...row, { left: R + gap }]) {
    const end = r.left - gap;
    if (end - x > (span ? span[1] - span[0] : 0)) span = [x, end];
    x = Math.max(x, r.right + gap);
  }
  const sky = h * 0.4;
  if (span && span[1] - span[0] >= 400 * z) {
    const width = Math.min(span[1] - span[0], 620 * z);
    const left = clamp((w - width) / 2, span[0], span[1] - width);
    out.push({ left, top: inset.top, width, most: floor(left, left + width, sky) - inset.top });
  }
  const width = Math.min(R - L, 760 * z);
  const left = (L + R - width) / 2;
  out.push({ left, top: under, width, most: floor(left, left + width, sky + h * 0.04) - under });
  // Or beside a play card that reaches up into that stretch.
  for (const r of lows) {
    if (r.top > sky) continue;
    const onLeft = r.left - L < R - r.right;
    const a = onLeft ? r.right + gap : L;
    const b = onLeft ? R : r.left - gap;
    const wide = Math.min(b - a, 620 * z);
    const x = clamp((w - wide) / 2, a, b - wide);
    out.push({ left: x, top: under, width: wide, most: floor(x, x + wide, sky + h * 0.04) - under });
  }
  return out;
}

// The width a flat card's text takes beside its row, so that each runs to
// two lines at most. `room` is what they share, `text` and `row` are their
// widths on one line, `fixed` is what the row's control takes. Null when
// they can't share it.
export function shareLine(room, text, row, fixed) {
  const a = text / 1.8;
  const b = fixed + row / 1.8;
  if (a + b > room) return null;
  const w = a + ((room - a - b) * text) / (text + row || 1);
  return Math.round(Math.max(Math.min(w, text + 2), room - (fixed + row + 2)));
}

// Where a one-line cue fits in the score's own row, over the radio caption
// under it. Null when it doesn't.
export function rowSpot({ w, cw, ch, hard = [], inset, gap = 8 }) {
  const row = hard.filter((r) => r.top < inset.top + ch).sort((p, q) => p.left - q.left);
  let x = inset.left;
  let span = null;
  for (const r of [...row, { left: w - inset.right + gap }]) {
    const end = r.left - gap;
    if (end - x > (span ? span[1] - span[0] : 0)) span = [x, end];
    x = Math.max(x, r.right + gap);
  }
  if (!span || span[1] - span[0] < cw) return null;
  const left = Math.round((span[0] + span[1] - cw) / 2);
  const foot = row.reduce((m, r) => Math.max(m, r.bottom), inset.top + ch);
  const top = Math.max(inset.top, Math.min(inset.top + (foot - inset.top - ch) / 2, foot - ch));
  const box = { left, top, right: left + cw, bottom: top + ch };
  return hard.some((r) => area(box, grow(r, gap - 1)) > 0) ? null : { left, top };
}

// scene: "pre" | "live" | "post". hard: HUD rects. soft: receivers.
// near: the result bar. keep: the anchor held so far. inset: the HUD's own
// margins. Returns { left, top, anchor: { x, y, ax, up }, clear }.
// `align` "right" sets a card over the right end of the result bar; `low`
// keeps a short screen's card in the corner, `corner` in the top right one.
export function placeCard({ w, h, cw, ch, hard = [], soft = [], near = null, keep = null, scene = "pre", cam = "helmet", edge = 12, inset = null, gap = 10, align = "", low = false, corner = false }) {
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
  // scoreboard on an upright phone, low in play (off the held ball in the
  // helmet view, centered from the sky), beside the grade afterwards.
  let wantX = maxX;
  let wantY = maxY;
  let ax = 1;
  let up = true;
  if (scene === "live") {
    wantX = midX;
    ax = 0.5;
    if (near) {
      // Beside the choice it explains.
      wantX = clamp((near.left + near.right - cw) / 2, minX, maxX);
      wantY = clamp(near.top - gap - ch, minY, maxY);
    }
  } else if (scene === "post") {
    ax = 0;
    wantX = minX;
    if (near) {
      const right = align === "right" && !tall;
      const beside = !tall && (right ? near.right + gap + cw <= w - m.right : near.left - gap - cw >= minX);
      if (right) {
        ax = 1;
        wantX = maxX;
      }
      if (!beside) {
        wantX = tall ? midX : clamp(right ? near.right - cw : near.left, minX, maxX);
        wantY = clamp(near.top - gap - ch, minY, maxY);
        if (tall) ax = 0.5;
      }
    }
  } else if (corner && isShort(w, h)) {
    wantY = clamp(hard.reduce((y, r) => (r.bottom < h * 0.25 && r.right > maxX ? Math.max(y, r.bottom + gap) : y), minY), minY, maxY);
  } else if (tall || (isShort(w, h) && !low)) {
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
  const ball = scene === "live" && !near && cam !== "sky" ? heldZone(w, h) : null;
  const ballAt = (r) => (ball ? area(r, ball) : 0);
  if (ball) {
    // Left of the ball, where the hands don't carry it; else right of it;
    // else just over it.
    const leftX = ball.left - gap - cw;
    const rightX = ball.right + gap;
    const fits = (x) => x >= minX && x <= maxX && hitAt(box(x, maxY)) === 0;
    if (fits(leftX)) {
      wantX = leftX;
      ax = 1;
    } else if (fits(rightX)) {
      wantX = rightX;
      ax = 0;
    } else wantY = clamp(ball.top - gap - ch, minY, maxY);
  }
  const softAt = (r) => {
    let c = 0;
    for (const o of soft) c += (area(r, o) / Math.max(1, (o.right - o.left) * (o.bottom - o.top))) * 60;
    return c;
  };
  const pinned = scene === "live" && !!near;
  const cost = (x, y) => {
    const r = box(x, y);
    const hit = hitAt(r);
    let c = hit > 0 ? 1000 + (hit / own) * 1000 : 0;
    c += softAt(r) * (pinned ? 0.2 : 1);
    if (ball) {
      // Dearer than a receiver's tag, far cheaper than the HUD.
      const on = ballAt(r);
      if (on > 0) c += 80 + (on / own) * 80;
    }
    // Over the ball on a short screen is nearer home than the top row.
    c += (area(r, zone) / own) * (pinned ? 4 : scene === "post" ? 20 : ball && isShort(w, h) ? 8 : 30);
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
    if (hitAt(r) === 0 && (pinned || keep.after || (softAt(r) === 0 && ballAt(r) === 0))) return done(x, y, true, keep);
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
    if (ball) {
      xs.add(clamp(o.right + gap, minX, maxX));
      xs.add(clamp(o.left - gap - cw, minX, maxX));
    }
  }
  if (ball) {
    xs.add(clamp(ball.left - gap - cw, minX, maxX));
    xs.add(clamp(ball.right + gap, minX, maxX));
    ys.add(clamp(ball.top - gap - ch, minY, maxY));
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
