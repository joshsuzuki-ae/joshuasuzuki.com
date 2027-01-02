// Room round the helmet camera while the quarterback goes down
// (js/gameday/down-view.js). Men of either side who had no part in the hit pull up
// short of the lowered view and drift aside from its middle, so that they
// are seen standing over him and don't run through the lens. Whoever made
// the hit is kept off the lens too, nearer.
import { easePush } from "./down-fit.js";

// Yards over the ground from the lens to a bystander's chest, and to the
// tackler's; `soft` the band it eases in over; `most` the furthest anyone
// is moved; `out` yards a second; `aside` how much of the push goes
// sideways out of the middle of the view.
export const DOWN_ROOM = Object.freeze({ by: 2.6, hit: 0.95, soft: 0.6, most: 2, out: 6, back: 1, aside: 0.6 });

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

function eased(d, r) {
  const S = DOWN_ROOM.soft;
  if (d >= r + S) return d;
  return d <= r - S ? r : d + ((r + S - d) * (r + S - d)) / (4 * S);
}

// Where he was drawn, for when he joins the tackle (pairs/takedown/inside.js).
function drawn(plan, id, x, y) {
  const at = (plan.drawn ||= new Map());
  const p = at.get(id);
  if (p) { p[0] = x; p[1] = y; } else at.set(id, [x, y]);
}

export function createDownRoom() {
  const held = new Map();
  return {
    drop() { held.clear(); },
    holds: (id) => held.has(id),
    // [x, y] to move this man by, or null. `from` is how far he was
    // already moved when the fall began. `ease`: gathered and shed smoothly.
    push(id, J, plan, dt, k, fresh, from, ease = false) {
      let H = held.get(id);
      const cx = (J.chest[0] + J.head[0]) / 2 - plan.x, cy = (J.chest[1] + J.head[1]) / 2 - plan.y;
      const d = Math.hypot(cx, cy) / k;
      const hit = id === plan.by, r = hit ? DOWN_ROOM.hit : DOWN_ROOM.by;
      if (!H) {
        if (d > r + DOWN_ROOM.soft && !from) { drawn(plan, id, plan.x + cx, plan.y + cy); return null; }
        held.set(id, (H = { x: from ? from[0] / k : 0, y: from ? from[1] / k : 0, side: 0, start: d }));
      }
      const fx = Math.cos(plan.toYaw), fy = Math.sin(plan.toYaw);
      const ux = d > 1e-3 ? cx / k / d : fx, uy = d > 1e-3 ? cy / k / d : fy;
      // A man already close at the hit is not thrown back the whole way.
      const goal = hit ? r : Math.min(r, Math.max(H.start + 1.3, 2.3));
      const want = eased(d, goal);
      let gx = 0, gy = 0;
      if (want > d) {
        const along = ux * fx + uy * fy, lat = -ux * fy + uy * fx;
        if (!H.side) H.side = Math.abs(lat) > 0.1 ? Math.sign(lat) : -(plan.side || 1);
        const w = hit ? 0 : DOWN_ROOM.aside * clamp((along - 0.6) / 0.4, 0, 1);
        let ax = ux * (1 - w) - fy * H.side * w, ay = uy * (1 - w) + fx * H.side * w;
        const n = Math.hypot(ax, ay) || 1; ax /= n; ay /= n;
        const x = ux * d, y = uy * d, b = x * ax + y * ay;
        const s = Math.min(DOWN_ROOM.most, -b + Math.sqrt(Math.max(0, b * b + want * want - d * d)));
        gx = ax * s; gy = ay * s;
      }
      if (fresh) { H.x = gx; H.y = gy; }
      else if (ease) {
        const grows = Math.hypot(gx, gy) >= Math.hypot(H.x, H.y);
        easePush(H, gx, gy, grows ? DOWN_ROOM.out * (hit ? 1.5 : 1) : DOWN_ROOM.back, dt, hit, grows);
      }
      else {
        const ex = gx - H.x, ey = gy - H.y, e = Math.hypot(ex, ey);
        const top = (Math.hypot(gx, gy) >= Math.hypot(H.x, H.y) ? DOWN_ROOM.out * (hit ? 1.5 : 1) : DOWN_ROOM.back) * dt;
        const m = e > top ? top / e : 1;
        H.x += ex * m; H.y += ey * m;
      }
      drawn(plan, id, plan.x + cx + H.x * k, plan.y + cy + H.y * k);
      return Math.abs(H.x) + Math.abs(H.y) > 1e-4 ? [H.x * k, H.y * k] : null;
    },
  };
}
