// Where the radio caption goes and in which form. No DOM, so tests run under
// Node. Every place comes from the measured rects of the other HUD pieces.
import { findSpot, freeSpan, overlaps } from "./live-spot.js";

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const PANELS = new Set(["drawer", "audibles"]);

// "short" for a sideways phone, "narrow" for an upright one, else "wide".
export function radioShape(W, H) {
  if (H <= 520) return "short";
  return W < 640 ? "narrow" : "wide";
}

export const panelOf = (obs) => obs.find((o) => PANELS.has(o.name)) || null;

const boxAt = (left, top, w, h) => ({ left, top, right: left + w, bottom: top + h });
const clearOf = (b, obs, gap) => !obs.some((o) => overlaps(b, o, gap - 0.5));
const inside = (b, r) => b.left >= r.left - 0.5 && b.right <= r.right + 0.5 && b.top >= r.top - 0.5 && b.bottom <= r.bottom + 0.5;

// The free stretch of a band that holds x, or the widest one.
function spanAt(obs, top, bottom, left, right, gap, x) {
  const cuts = obs.filter((o) => o.top < bottom + gap - 0.5 && o.bottom > top - gap + 0.5);
  let a = left;
  let b = right;
  for (const o of cuts) {
    if (o.left - gap <= x && o.right + gap >= x) return freeSpan(obs, top, bottom, left, right, gap);
    if (o.right + gap < x) a = Math.max(a, o.right + gap);
    else b = Math.min(b, o.left - gap);
  }
  return b > a ? { left: a, right: b } : null;
}

// With a panel open on a wide screen: one low strip resting on the panel's
// top edge, as wide as the panel. Under the panel when it hangs from the top.
// Over a panel so tall that the strip would hide the Mike, it waits in the
// stands under the far screen.
function overPanel({ W, H, z, gap, bounds, obs, panel, measure, seen }) {
  const pw = panel.right - panel.left;
  const cx = (panel.left + panel.right) / 2;
  const full = bounds.right - bounds.left;
  const least = Math.min(full, Math.max(pw, 600 * z));
  const sides = [
    { side: "over", y: (h) => panel.top - gap - h },
    { side: "under", y: (h) => panel.bottom + gap },
  ];
  // One line if it fits, denser type before a second line, and wider than
  // the panel only to stay within two.
  const fitIn = (room) => {
    const base = Math.min(least, room);
    const one = 50 * z;
    const pick = (form, cap) => ({ form, cap, min: base, ...measure(form, cap, base) });
    const a = pick("strip", base);
    if (a.h <= one) return a;
    const b = pick("dense", base);
    if (b.h <= 64 * z || room <= base + 40 * z) return b;
    const c = pick("dense", Math.min(room, Math.max(base, 900 * z)));
    return c.h < b.h ? c : b;
  };
  for (const { side, y } of sides) {
    let h = 38 * z;
    let fit = null;
    // The strip's height decides which neighbors share its band.
    for (let i = 0; i < 3; i++) {
      const top = y(h);
      const span = spanAt(obs, top, top + h, bounds.left, bounds.right, gap, cx);
      fit = null;
      if (!span || span.right - span.left < Math.min(least, 320 * z)) break;
      const s = fitIn(span.right - span.left);
      const left = clamp(Math.abs(s.w - pw) < 1.5 ? panel.left : cx - s.w / 2, span.left, Math.max(span.left, span.right - s.w));
      fit = { ...s, left, top: y(s.h), side };
      if (s.h <= h + 0.5) break;
      h = s.h;
    }
    if (!fit || !inside(boxAt(fit.left, fit.top, fit.w, fit.h), bounds) || !clearOf(boxAt(fit.left, fit.top, fit.w, fit.h), obs, gap)) continue;
    if (side === "over" && seen && Number.isFinite(seen.heads)) {
      const line = seen.heads - 40 * z;
      const stands = Math.max(bounds.top, seen.rect.bottom + gap);
      if (fit.top < line + 70 * z && fit.top + fit.h > line && stands + fit.h <= line) {
        const left = clamp(W / 2 - fit.w / 2, bounds.left, bounds.right - fit.w);
        if (clearOf(boxAt(left, stands, fit.w, fit.h), obs, gap)) return { ...fit, left, top: stands, side: "high" };
      }
    }
    return fit;
  }
  // Nowhere on the panel's edge: the nearest free place to it.
  const cap = Math.min(full, Math.max(least, W * 0.5));
  for (const c of [cap, Math.min(cap, 340 * z)]) {
    const s = measure("dense", c, 0);
    const spot = findSpot({ w: s.w, h: s.h, cx, y: panel.top - gap - s.h, dir: -1, bounds, obstacles: obs, gap });
    if (spot.fits) return { form: "dense", cap: c, min: 0, w: s.w, h: s.h, left: spot.left, top: spot.top, side: "near" };
  }
  return null;
}

// On a wide screen with no panel open: over the dock, beside the play card.
function overDock({ W, H, z, gap, bounds, obs, measure }) {
  const want = Math.min(820 * z, bounds.right - bounds.left);
  const least = Math.min(want, 340 * z);
  const full = measure("full", want, 0);
  const dock = obs.find((o) => o.name === "dock");
  const floor = dock ? Math.min(bounds.bottom, dock.top - gap) : bounds.bottom;
  const tries = [
    { y: floor - full.h, dir: -1 },
    { y: Math.max(bounds.top, H * 0.2), dir: 1 },
  ];
  for (const t of tries) {
    // Narrow it to the free stretch beside the play card before moving away.
    const span = freeSpan(obs, t.y, t.y + full.h, bounds.left, bounds.right, gap);
    let s = full;
    let cap = want;
    let y = t.y;
    let cx = W / 2;
    if (span && span.right - span.left >= least) {
      const room = span.right - span.left;
      if (room < s.w) {
        cap = room;
        s = measure("full", cap, 0);
        if (t.dir < 0) y = floor - s.h;
        const again = freeSpan(obs, y, y + s.h, bounds.left, bounds.right, gap);
        if (again && again.right - again.left >= least && again.right - again.left < s.w) {
          cap = again.right - again.left;
          s = measure("full", cap, 0);
          if (t.dir < 0) y = floor - s.h;
        }
      }
      cx = clamp(W / 2, span.left + s.w / 2, span.right - s.w / 2);
    }
    const spot = findSpot({ w: s.w, h: s.h, cx, y, dir: t.dir, bounds, obstacles: obs, gap, reach: H * 0.22 });
    if (spot.fits) return { form: "full", cap, min: 0, w: s.w, h: s.h, left: spot.left, top: spot.top, side: t.dir < 0 ? "low" : "high" };
  }
  const spot = findSpot({ w: full.w, h: full.h, cx: W / 2, y: tries[0].y, dir: -1, bounds, obstacles: obs, gap });
  return spot.fits ? { form: "full", cap: want, min: 0, w: full.w, h: full.h, left: spot.left, top: spot.top, side: "near" } : null;
}

// The lowest a phone caption's foot goes before it crowds the players and
// the tag over the Mike.
export function radioFloor(seen, H, z = 1) {
  if (!seen || !Number.isFinite(seen.heads)) return H * 0.5;
  return clamp(seen.heads - 36 * z, H * 0.25, H * 0.6);
}

// The best place for a w×h caption on a phone. It belongs high, under the
// score bug, which leaves the far screen and the raised edge chips clear.
// Covering the far screen or the players costs, so where neither can be
// avoided it takes the lesser harm.
export function phoneSpot({ w, h, W, H, z = 1, gap, air = gap, bounds, obs, seen, floor }) {
  const board = seen && seen.rect;
  const x0 = clamp(W / 2 - w / 2, bounds.left, Math.max(bounds.left, bounds.right - w));
  const y0 = bounds.top;
  if (w > bounds.right - bounds.left + 0.5 || h > bounds.bottom - bounds.top + 0.5) return null;
  const clampX = (x) => clamp(x, bounds.left, bounds.right - w);
  const clampY = (v) => clamp(v, bounds.top, bounds.bottom - h);
  const ys = new Set([y0]);
  const xs = new Set([x0]);
  if (board) {
    ys.add(clampY(board.bottom + air));
    ys.add(clampY(board.top - air - h));
    ys.add(clampY(floor - h));
    xs.add(clampX(board.right + air));
    xs.add(clampX(board.left - air - w));
  }
  for (const o of obs) {
    ys.add(clampY(o.bottom + gap));
    ys.add(clampY(o.top - gap - h));
    xs.add(clampX(o.right + gap));
    xs.add(clampX(o.left - gap - w));
  }
  // Only the part of the screen in view counts.
  const view = board && { left: Math.max(0, board.left), right: Math.min(W, board.right), top: Math.max(bounds.top - gap, board.top), bottom: Math.min(H, board.bottom) };
  const area = view ? Math.max(1, (view.right - view.left) * (view.bottom - view.top)) : 1;
  let best = null;
  for (const v of ys) {
    const over = Math.max(0, v + h - floor);
    const row = (v - y0) * 0.5 + (over > 0 ? over * 4 + Math.min(over, 10) * 4 : 0);
    for (const x of xs) {
      const dx = Math.abs(x - x0);
      let cost = row + (dx > 1 ? dx * 0.6 + 30 * z : 0);
      if (best && cost >= best.cost) continue;
      const b = boxAt(x, v, w, h);
      if (!clearOf(b, obs, gap)) continue;
      let cover = 0;
      if (view && view.bottom > view.top && overlaps(b, board, air - 0.5)) {
        const ox = Math.max(0, Math.min(b.right, view.right) - Math.max(b.left, view.left));
        const oy = Math.max(0, Math.min(b.bottom, view.bottom) - Math.max(b.top, view.top));
        cover = (ox * oy) / area;
        // Level with the screen, a turn of the head brings it back across.
        cost += cover > 0 ? 60 * z + cover * 260 * z : 12 * z;
      }
      if (!best || cost < best.cost) best = { left: x, top: v, cost, cover, over };
    }
  }
  return best;
}

function onPhone({ W, H, z, gap, bounds, obs, seen, measure, shape }) {
  const full = bounds.right - bounds.left;
  const most = shape === "short" ? Math.min(full, 760 * z) : Math.min(full, 480 * z);
  const floor = radioFloor(seen, H, z);
  const air = 6 * z;
  const ask = { W, H, z, gap, air, bounds, obs, seen, floor };
  let best = null;
  const tryOne = (form, cap, extra) => {
    const s = measure(form, cap, 0);
    const spot = phoneSpot({ ...ask, w: s.w, h: s.h });
    if (spot && (!best || spot.cost + extra < best.cost)) best = { form, cap, min: 0, w: s.w, h: s.h, left: spot.left, top: spot.top, side: "high", cost: spot.cost + extra, cover: spot.cover, over: spot.over };
    return s;
  };
  const first = tryOne("compact", most, 0);
  const good = () => best && best.cover === 0 && best.over <= 8 * z;
  if (good()) return best;
  // Tighter type when that keeps it clear.
  tryOne("tight", full, 24 * z);
  if (good()) return best;
  // Narrower, to fit beside the play card or the far screen.
  const caps = new Set();
  const band = (top) => freeSpan(obs, top, top + first.h, bounds.left, bounds.right, gap);
  for (const top of [bounds.top, seen ? seen.rect.bottom + air : bounds.top, bounds.top + first.h]) {
    const span = band(top);
    if (span) caps.add(Math.floor(span.right - span.left));
  }
  if (seen) for (const room of [bounds.right - seen.rect.right - air, seen.rect.left - air - bounds.left]) caps.add(Math.floor(room));
  for (const cap of caps) if (cap >= 220 * z && cap < first.w - 8) tryOne("tight", cap, 40 * z);
  return best;
}

// Where the caption goes. `measure(form, cap, min)` gives its { w, h } in
// stage pixels. Returns { form, cap, min, w, h, left, top, side } or null.
export function radioSpot({ W, H, z = 1, edge, top, obs, seen = null, measure }) {
  const shape = radioShape(W, H);
  const gap = (shape === "wide" ? 10 : 8) * z;
  const bounds = { left: edge, top: top + gap, right: W - edge, bottom: H - edge };
  const ask = { W, H, z, gap, bounds, obs, seen, measure, shape };
  if (shape !== "wide") return onPhone(ask);
  const panel = panelOf(obs);
  return panel ? overPanel({ ...ask, panel }) : overDock(ask);
}

// Whether a caption already placed may stay where it is. It moves when the
// screen changes size, when something now covers its place, when a panel
// opens or closes on a wide screen, or when the panel it rests on moves.
export function mayHold(held, { W, H, z = 1, obs }) {
  if (!held || held.W !== W || held.H !== H || held.z !== z) return false;
  const shape = radioShape(W, H);
  const b = boxAt(held.left, held.top, held.w, held.h);
  if (!clearOf(b, obs, (shape === "wide" ? 10 : 8) * z)) return false;
  const panel = panelOf(obs);
  const was = held.panel;
  if (shape === "wide") {
    if (!!panel !== !!was) return false;
    if (panel && (Math.abs(panel.top - was.top) > 1 || Math.abs(panel.left - was.left) > 1 || Math.abs(panel.right - was.right) > 1 || Math.abs(panel.bottom - was.bottom) > 1)) return false;
  }
  // Something it had stepped around is gone or has shrunk: go back home.
  if (held.moved && held.obs.some((o) => !obs.some((n) => n.name === o.name && Math.abs(n.top - o.top) < 4 && Math.abs(n.right - o.right) < 4 && Math.abs(n.left - o.left) < 4))) return false;
  return true;
}

// Whether the far screen has jumped, as when the camera cuts to a new snap.
export function boardJumped(a, b, H) {
  if (!a || !b) return !!a !== !!b;
  return Math.abs(a.rect.top - b.rect.top) > 6 || Math.abs(a.rect.bottom - b.rect.bottom) > 6 || Math.abs(a.rect.left - b.rect.left) > H * 0.05;
}
