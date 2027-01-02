// Room round the lowered helmet view on the standard renderer, which has
// no room of its own for a tackle (gfx/camera/down-room.js does this on
// the other). While he goes down, the man who hit him and whoever else is
// close are drawn a step further off. Positions are moved for the draw
// only and put back by restoreNearLens() in view.js.
import { fallTold } from "../../../js/gameday/down-view.js";
import { clamp, smooth, wrap } from "./track.js";

// Yards from the lens kept by the tackler and by anyone else; `out` yards
// a second they are moved; `most` the furthest.
export const ROOM = Object.freeze({ hit: 1.35, by: 2.4, out: 5, most: 1.8 });

export function createDownRoom() {
  const held = new Map();
  let of = null;

  function move(p, F, dt, shifts) {
    const hit = p.id === F.by, r = hit ? ROOM.hit : ROOM.by;
    const dx = p.x - F.x, dy = p.y - F.y, d = Math.hypot(dx, dy);
    let H = held.get(p.id);
    if (!H) {
      if (d > r + 1 && !hit) return shifts;
      held.set(p.id, (H = { x: 0, y: 0, way: d > 0.1 ? Math.atan2(dy, dx) : F.yaw }));
    }
    let gx = 0, gy = 0;
    if (hit && F.keep) {
      // Held in front, off the middle of the picture.
      const way = H.way + clamp(wrap(F.bear - H.way), -0.9, 0.9), far = Math.max(d, r);
      gx = Math.cos(way) * far - dx; gy = Math.sin(way) * far - dy;
    } else if (d < r) {
      const way = d > 0.3 ? Math.atan2(dy, dx) : H.way;
      gx = Math.cos(way) * (r - d); gy = Math.sin(way) * (r - d);
    }
    const g = Math.hypot(gx, gy);
    if (g > ROOM.most) { gx *= ROOM.most / g; gy *= ROOM.most / g; }
    const w = smooth(F.t / 0.25);
    gx *= w; gy *= w;
    const ex = gx - H.x, ey = gy - H.y, e = Math.hypot(ex, ey), top = ROOM.out * Math.max(0, dt);
    const m = e > top ? top / e : 1;
    H.x += ex * m; H.y += ey * m;
    if (Math.abs(H.x) + Math.abs(H.y) < 1e-4) return shifts;
    (shifts ||= []).push([p, p.x, p.y]);
    p.x += H.x; p.y += H.y;
    return shifts;
  }

  return {
    // `shifts`: those already made this frame, or null.
    shift(s, dt, shifts = null) {
      const F = s.tackle || s.phase === "dead" ? fallTold(s) : null;
      if (F !== of) { held.clear(); of = F; }
      if (!F) return shifts;
      for (const p of s.defense) shifts = move(p, F, dt, shifts);
      return shifts;
    },
    // Whether his own body should be left out: the view has sunk into it.
    hides(s) {
      const F = s.tackle && s.phase === "live" ? fallTold(s) : null;
      return !!F && F.z < F.stand - 0.3;
    },
  };
}
