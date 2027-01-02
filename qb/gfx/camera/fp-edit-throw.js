// How First Person's broadcast replay shows the throw: when it may cut
// away from the passer, and how a shot on him holds him through it.
import { clamp, lerp, smooth } from "./geom.js";

// Seconds the passer stays on screen after the ball leaves, at the least
// and as liked, and the least a catch shot has before the ball arrives.
export const FOLLOW = { least: 0.22, most: 0.4, lead: 0.3 };

// When to cut from the passer to the catch, or null when the flight is
// too short to show both the follow-through and the catch in shots of
// their own. `lo` and `hi` bound where a cut may fall.
export function cutAfterThrow(A, lo, hi) {
  const first = Math.max(lo, A.relT + FOLLOW.least), last = Math.min(hi, A.keyT - FOLLOW.lead);
  if (first > last) return null;
  return clamp(A.relT + clamp(A.T * 0.36, FOLLOW.least, FOLLOW.most), first, last);
}

// A number 0..1 fixed for the play, for variety that repeats.
export function diceOf(A) {
  const x = Math.sin(A.relT * 12.9898 + A.from.x * 78.233 + A.to.y * 37.719) * 43758.5453;
  return x - Math.floor(x);
}

// The passer with room about him and a little toward where he throws.
// The ball is held for its first yards.
export function passerFrame(kit, A, { pad = 0.9, reach = 2.5, ahead = 0.8 } = {}) {
  const ux = Math.cos(A.heading), uy = Math.sin(A.heading);
  return (t, ball) => {
    const pts = [], q = kit.body(pts, A.qb, t, pad);
    const k = smooth(1 - (A.relT - t) / 0.8) * ahead;
    pts.push([q.x, q.y, 2.6]);
    if (t > A.relT && reach > 0) {
      const dx = ball.x - q.x, dy = ball.y - q.y, d = Math.hypot(dx, dy) || 1, r = Math.min(1, reach / d);
      pts.push([q.x + dx * r, q.y + dy * r, lerp(1.5, Math.min(ball.z, 4), r) + 0.3]);
    }
    return { c: [q.x + ux * k, q.y + uy * k, 1.2], pts };
  };
}

// A wider shot that stays with the passer through his throw and takes in
// the ball as it leaves.
export function pocketFrame(kit, A) {
  const ux = Math.cos(A.heading), uy = Math.sin(A.heading);
  return (t, ball) => {
    const pts = [], q = kit.body(pts, A.qb, t, 3);
    const k = 1.5 * smooth(1 - (A.relT - t) / 1.0);
    for (const dx of [-3.5, 3.5]) pts.push([q.x + dx, q.y + 4, 1]);
    let cx = q.x + ux * k, cy = q.y + 1.5 + uy * k;
    if (t > A.relT) {
      pts.push([ball.x, ball.y, ball.z + 0.4]);
      const w = 0.3 * smooth((t - A.relT) / 0.5);
      cx = lerp(cx, ball.x, w); cy = lerp(cy, ball.y, w);
    }
    return { c: [cx, cy, 1.1], pts };
  };
}
