// Camera carts that roll along their tracks with the play. Where each
// has been is kept on the sideline's clock, so a replay, paused or
// scrubbed, finds it where it was. No drawing here.
import { clamp } from "./noise.js";

const { abs, max, min, floor, sqrt } = Math;
const RATE = 20, KEEP = 150 * RATE, TOP = 7, PULL = 3.2;

export function createCart(track) {
  return { x: track.x, y: track.y, len: track.len, k0: 0, path: [], v: 0, goal: 0, going: false, s: 0, from: 0, id: 0 };
}

// Where a cart waits for a snap. The whole field is folded onto the
// track, leaving room ahead to follow the play.
export const cartHome = (c, los) => clamp((los - 15) / 75, 0, 1) * c.len * 0.6 + c.len * 0.05;

export function parkCart(c, s, t) {
  c.k0 = floor(t * RATE); c.path.length = 0; c.path.push(clamp(s, 0, c.len));
  c.s = c.goal = c.from = c.path[0]; c.v = 0; c.going = false; c.id = 0;
}

// Forgets what came after `t`.
export function cutCart(c, t) {
  const n = max(1, floor(t * RATE) - c.k0 + 1);
  if (n >= c.path.length) return;
  const a = c.path[n - 1], b = c.path[max(0, n - 2)];
  c.path.length = n; c.v = (a - b) * RATE; c.goal = a; c.going = abs(c.v) > 0.05;
}

export function cartAt(c, t) {
  const P = c.path, q = clamp(t * RATE - c.k0, 0, P.length - 1), i = floor(q), j = min(P.length - 1, i + 1);
  return P[i] + (P[j] - P[i]) * (q - i);
}

function steer(c, S) {
  const here = c.path[c.path.length - 1], p = S.play;
  if (p && p.id !== c.id) { c.id = p.id; c.from = here; }
  let want = c.goal, top = TOP;
  if (S.live && p) {
    const gain = S.focus[1] - p.los;
    // Off with the throw or the run; a drop in the pocket is let be.
    if (S.phase === "air" || S.phase === "yac" || gain > 1.5) {
      const lead = clamp(S.speed, -8, 10) * 0.35;
      want = c.from + clamp(gain + lead, -8, 45) * 0.55;
    }
  } else if (!p) { want = cartHome(c, S.los); top = 3.5; }
  want = clamp(want, 0, c.len);
  if (c.going || abs(want - here) > 1) { c.goal = want; c.going = true; }
  const gap = c.goal - here;
  const aim = c.going ? Math.sign(gap) * min(top, sqrt(2 * PULL * 0.8 * abs(gap)), abs(gap) * 3) : 0;
  c.v += clamp(aim - c.v, -PULL / RATE, PULL / RATE);
  let s = here + c.v / RATE;
  if (s <= 0 || s >= c.len) { s = clamp(s, 0, c.len); c.v = 0; }
  if (abs(gap) < 0.05 && abs(c.v) < 0.2) { c.going = false; c.v = 0; }
  c.path.push(s);
}

// Drives on until the path reaches `t`, and returns where the cart is.
export function driveCart(c, t, S) {
  const need = Math.ceil(t * RATE) - c.k0;
  if (need - c.path.length > 200) { c.k0 = need - 200; c.path = [c.path[c.path.length - 1]]; }
  while (c.path.length <= need) steer(c, S);
  if (c.path.length > KEEP) { const d = c.path.length - KEEP + 400; c.path = c.path.slice(d); c.k0 += d; }
  return (c.s = cartAt(c, t));
}
