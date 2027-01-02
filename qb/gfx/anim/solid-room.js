// Trims the older ways of stepping a free man aside, on snaps with solid
// bodies: beside a block and round a pile (pairs/director.js), and off
// bodies lying on the turf (clear.js). There he moves only as far as he
// must, and never into somebody else.
import { solidDrawn } from "./solid-drawn.js";

export const ROOM = {
  on: true,
  slack: -0.04, // yards of daylight asked beside a block; below 0 lets pads touch
  give: 0.2, // furthest a man steps aside for a block
  clear: 0.55, // yards kept from the line of a body in a pile
  crowd: 0.55, // furthest a man steps off a pile
  gap: 0.55, // nearest such a step may bring him to a neighbour
  walk: 0.75, // and nearest a walk off a lying body may, at scale 1
  far: 1.1, // furthest that walk goes
};
export const trimsRoom = (s) => ROOM.on && solidDrawn(s);

const hyp = (x, y) => Math.sqrt(x * x + y * y);

// Cuts the step (dx, dy) from (x, y) short of every neighbour in `near`
// ([x, y, x, y, ...]), sliding along them. Returns [dx, dy].
export function shortOf(x, y, dx, dy, near, gap) {
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < near.length; i += 2) {
      const ox = near[i] - x, oy = near[i + 1] - y, d0 = hyp(ox, oy);
      const ex = ox - dx, ey = oy - dy, d = hyp(ex, ey), keep = Math.min(gap, d0);
      if (d >= keep || d0 < 1e-4) continue;
      // Take off what goes toward him.
      const ux = ox / d0, uy = oy / d0, into = dx * ux + dy * uy;
      if (into <= 0) continue;
      const lat = Math.abs(-dx * uy + dy * ux), room = lat < keep ? d0 - Math.sqrt(keep * keep - lat * lat) : into;
      const cut = into - Math.max(0, room);
      if (cut > 0) { dx -= ux * cut; dy -= uy * cut; }
    }
  }
  return [dx, dy];
}

const near = [];
// The same for a man of the contact director. `where(p)` gives his spot
// in the director's yards, or null to pass him over.
export function trimStep(p, x, y, dx, dy, most, all, where, skip) {
  const l = hyp(dx, dy);
  if (l < 1e-4) return [dx, dy];
  if (l > most) { dx *= most / l; dy *= most / l; }
  near.length = 0;
  for (const q of all) {
    if (q === p || (skip && skip(q))) continue;
    const at = where(q);
    if (!at || Math.abs(at[0] - x) > 2 || Math.abs(at[1] - y) > 2) continue;
    near.push(at[0], at[1]);
  }
  return shortOf(x, y, dx, dy, near, ROOM.gap);
}

// Where everyone stands at the start of a post-whistle frame.
const spots = [];
export function noteSpots(list, men, down) {
  spots.length = 0;
  for (const it of list) {
    if (down(it)) continue;
    const o = men.get(it.p.id);
    spots.push(it, it.x + (o ? o.x : 0), it.y + (o ? o.y : 0));
  }
}
// Bends the walk (gx, gy) of `it` off a lying body round men on their feet.
export function walkRound(it, x, y, gx, gy, scale, out) {
  out[0] = gx; out[1] = gy;
  const sp = hyp(gx, gy);
  if (sp < 1e-4) return out;
  const gap = ROOM.walk * scale, look = Math.max(0.2 * scale, sp * 0.3);
  let ux = gx / sp, uy = gy / sp;
  for (let i = 0; i < spots.length; i += 3) {
    if (spots[i] === it) continue;
    const ox = spots[i + 1] - x, oy = spots[i + 2] - y;
    if (Math.abs(ox) > gap + look || Math.abs(oy) > gap + look) continue;
    const d = hyp(ox, oy);
    if (d < 1e-4 || d > gap + look) continue;
    const nx = ox / d, ny = oy / d, into = ux * nx + uy * ny;
    if (into <= 0) continue;
    const hold = Math.min(1, (gap + look - d) / look);
    ux -= nx * into * hold; uy -= ny * into * hold;
  }
  const l = hyp(ux, uy), f = (l > 1e-3 ? Math.min(1, l * 1.4) / l : 0) * sp;
  out[0] = ux * f; out[1] = uy * f;
  return out;
}
export const dropSpots = () => { spots.length = 0; };
