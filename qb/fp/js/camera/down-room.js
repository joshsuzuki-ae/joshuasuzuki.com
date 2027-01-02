// Room round the lowered helmet view on the standard renderer, which has
// no room of its own for a tackle (gfx/camera/down-room.js does this on
// the other). That renderer keeps everyone on his feet until the whistle,
// so the man who hit him stays up over him for the moment after it too,
// and he and whoever else is close are drawn a step further off.
// Positions are moved for the draw only and put back by restoreNearLens()
// in view.js.
import { fallTold } from "../../../js/gameday/down-view.js";
import { clamp, smooth, wrap } from "./track.js";

// Yards from the lens kept by the tackler and by anyone else; `out` yards
// a second they are moved; `most` the furthest.
export const ROOM = Object.freeze({ hit: 1.2, far: 1.7, by: 2.6, out: 5, most: 2.2, low: 0.85, look: 0.14 });
const NOBODY = new Set();

export function createDownRoom() {
  const held = new Map();
  let of = null;
  const extra = { fallers: NOBODY, deadFor: 0 };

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
      // Held in front, off the middle of the picture, further as he sinks.
      const way = H.way + clamp(wrap(F.bear - H.way), -0.9, 0.9), far = Math.max(d, r + (ROOM.far - r) * smooth(F.t / F.lands));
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
      if (F !== of) {
        held.clear(); of = F;
        // Men still standing are seen whole from a little higher.
        if (F) { F.low = Math.max(F.low, Math.min(F.stand, ROOM.low)); F.rest += ROOM.look; }
      }
      if (!F) return shifts;
      for (const p of s.defense) shifts = move(p, F, dt, shifts);
      for (const p of s.offense) if (p !== s.qb) shifts = move(p, F, dt, shifts);
      return shifts;
    },
    // What to draw the moment after the whistle with, or null.
    extra(s, deadFor) {
      if (s.phase !== "dead" || !fallTold(s)) return null;
      extra.deadFor = deadFor;
      return extra;
    },
    // Whether the view lies over the yardage mark, on either renderer.
    over: (s) => s.phase === "dead" && !!fallTold(s),
    // Whether his own body should be left out: the view has sunk into it.
    // `picture`: the other renderer, whose hands sink out of sight first
    // and whose body under them would then stand in the view.
    hides(s, picture = null) {
      const F = s.tackle && s.phase === "live" ? fallTold(s) : null;
      if (!F) return false;
      if (!picture) return F.z < F.stand - 0.3;
      if (F.bare) return true;
      const w = picture.world && picture.world.world, core = w && w.parts && w.parts.players && w.parts.players.core;
      const m = core && core.men && core.men.get ? core.men.get(s.qb.id) : null;
      const g = m && m.grip ? m.grip.eyes : null;
      if (g && g.locked) F.grip = g.grow;
      else if (F.t > 0.05 && (!g || g.grow < 1 + ((F.grip || 1.25) - 1) * 0.5)) F.bare = true;
      return !!F.bare;
    },
  };
}
