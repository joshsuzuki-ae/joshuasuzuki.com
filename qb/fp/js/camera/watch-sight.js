// Seeing the catch past the men in between from about his own eye height
// (see watch.js). The head leans a little to one side, the least that
// clears the look. Nobody on the field is moved for it.
import { clamp, lerp, smooth, createTrack, trackPlan, trackTo } from "./track.js";

// A man's half width and height as drawn, and what linemen add. `see` is
// the heights on the watched man the look tries to reach. Men nearer than
// `room` stay drawn, eased off to about that far (mesh-keep.js).
export const SIGHT = Object.freeze({ body: 0.36, wide: 0.08, top: 2.05, big: 0.15, from: 0.3, room: 1.15, gap: 2.5 });
// The lean: `most` yards either way, tried in `steps`; `cost` per yard
// keeps it small. It takes `quick` to `slow` seconds. (His hands stay with
// a camera within `reach` of his eyes.) While he leans, up to `hold` yards
// of his own sideways sway in the follow-through is taken out.
export const LEAN = Object.freeze({ most: 0.75, steps: 8, cost: 0.08, least: 0.05, quick: 0.5, slow: 1.2, reach: 0.78, hold: 0.35 });

const isBig = (p) => p.pos === "OL" || p.pos === "DL" || p.pos === "EDGE";
const HEIGHTS = [1.2, 1.55, 1.9];
// How much of `ahead` seconds a man is taken to hold his pace for: men at
// the line stop and start.
const carry = (p, ahead) => (isBig(p) || p.block ? Math.min(ahead, 0.8) * 0.8 : Math.min(ahead, 1) * 0.85);
const WIDTHS = [-0.2, 0, 0.2];

// How much of a man at (x, y) is hidden from (ex, ey, ez), 0..1, with
// everyone `ahead` seconds on.
export function hidden(s, ex, ey, ez, x, y, skip, ahead = 0) {
  const dx = x - ex;
  const dy = y - ey;
  const d = Math.hypot(dx, dy);
  if (d < 4) return 0;
  const ux = dx / d;
  const uy = dy / d;
  let worst = 0;
  let sum = 0;
  for (let side = 0; side < 2; side++) {
    const list = side ? s.defense : s.offense;
    if (!list) continue;
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      if (p === s.qb || p.id === skip || p.down > 0) continue;
      const on = ahead > 0 ? carry(p, ahead) : 0;
      const px = p.x + (p.vx || 0) * on - ex;
      const py = p.y + (p.vy || 0) * on - ey;
      let along = px * ux + py * uy;
      if (along < SIGHT.from || along > d - SIGHT.gap) continue;
      let off = px * uy - py * ux;
      if (off > 1 || off < -1) continue;
      if (along < SIGHT.room) {
        const out = SIGHT.room / Math.max(0.3, Math.min(SIGHT.room, Math.hypot(px, py)));
        along *= out;
        off *= out;
      }
      const big = isBig(p);
      const hw = SIGHT.body + (big ? SIGHT.wide : 0);
      const top = SIGHT.top + (big ? SIGHT.big : 0);
      const t = along / d;
      let c = 0;
      for (let h = 0; h < 3; h++) {
        const zl = ez + (HEIGHTS[h] - ez) * t;
        const under = smooth((top + 0.1 - zl) / 0.3);
        if (under <= 0) continue;
        const w = lerp(hw, 0.2, smooth((zl - (top - 0.5)) / 0.25));
        for (let j = 0; j < 3; j++) c += under * (1 - smooth((Math.abs(off - WIDTHS[j] * t) - w + 0.08) / 0.2));
      }
      c /= 9;
      sum += c;
      if (c > worst) worst = c;
    }
  }
  return Math.min(1, worst + 0.3 * (sum - worst));
}

// The lean (yards, + to the right of the look) that best clears the look
// at (x, y) from (ex, ey, ez). `was` is the lean it has.
export function leanFor(s, ex, ey, ez, x, y, skip, ahead, was = 0, most = LEAN.most) {
  const dx = x - ex;
  const dy = y - ey;
  const d = Math.hypot(dx, dy);
  if (d < 4) return was;
  const rx = dy / d;
  const ry = -dx / d;
  const on = Math.min(ahead, 1.2);
  const cost = (l) => {
    const cx = ex + rx * l;
    const cy = ey + ry * l;
    let c = hidden(s, cx, cy, ez, x, y, skip, on);
    if (on > 0.2) c = 0.65 * c + 0.35 * hidden(s, cx, cy, ez, x, y, skip, on * 0.7);
    return c;
  };
  const here = cost(was);
  if (here < LEAN.least) return was;
  let best = was;
  let low = here;
  for (let i = 1; i <= LEAN.steps; i++) {
    for (let k = -1; k <= 1; k += 2) {
      // Once leaning one way it keeps to that side.
      if (was * k < 0) continue;
      const l = (k * most * i) / LEAN.steps;
      const c = cost(l) + LEAN.cost * Math.abs(l - was);
      if (c < low - 0.03) {
        low = c;
        best = l;
      }
    }
  }
  return best;
}

// ------------------------------------------------------------ the lean, moving

export function createSight() {
  return { lean: 0, want: 0, k: createTrack(0), rx: 1, ry: 0, x0: 0, y0: 0, by: 0 };
}

// Sets the way a lean goes: across the look at (x, y).
export function aimLean(o, ex, ey, x, y) {
  const d = Math.hypot(x - ex, y - ey) || 1;
  o.rx = (y - ey) / d;
  o.ry = -(x - ex) / d;
  o.x0 = ex;
  o.y0 = ey;
}

// How far across the look the camera stands from eyes now at (ex, ey).
export function leanNow(o, ex, ey) {
  const sway = (ex - o.x0) * o.rx + (ey - o.y0) * o.ry;
  const held = clamp(sway, -LEAN.hold, LEAN.hold) * smooth(Math.abs(o.lean) / 0.3);
  o.by = clamp(o.lean - held, -LEAN.reach, LEAN.reach);
  return o.by;
}

// Sets off for a new lean, to be there in about `T` seconds.
export function leanTo(o, want, T) {
  if (want === o.want) return;
  o.want = want;
  trackPlan(o.k, want, 0, clamp(T, LEAN.quick, LEAN.slow), 3);
}
export const leaning = (o) => !!o.k.move;
export function stepLean(o, dt) {
  if (o.k.move) o.lean = trackTo(o.k, o.want, 0, 10, dt);
}
