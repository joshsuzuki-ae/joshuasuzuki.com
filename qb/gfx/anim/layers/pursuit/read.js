// What a pursuer makes of the chase: how hard he goes, when he breaks
// down, and when he throws himself into the hit. Records the simulation
// writes (s.breakdowns, s.misses, s.tackle) lead where they exist; the
// paths of the two men stand in where they don't.
import { clamp, smooth } from "../../locomotion/math.js";

export const FAR = 30; // yards off beyond which a chaser runs as he did
const TOUCH = 0.9; // yards between the two when a tackle is made

export const createRead = () => ({ gap: 0, closing: 0, eta: 9, square: 0, front: 0, meets: 0, toward: 0, drive: 0, urge: 0, gather: 0, reach: 0, hit: 0, close: 0, lunge: 0 });

// `rx, ry` run from him to the carrier. Fills `o`.
export function readApproach(o, rx, ry, vx, vy, cvx, cvy, top = 9.5) {
  const gap = Math.hypot(rx, ry) || 1e-3, ux = rx / gap, uy = ry / gap;
  const v = Math.hypot(vx, vy), cv = Math.hypot(cvx, cvy);
  const wx = vx - cvx, wy = vy - cvy, w2 = wx * wx + wy * wy;
  const closing = wx * ux + wy * uy;
  const left = Math.max(0, gap - TOUCH), eta = left / Math.max(closing, 1.2);
  const front = -(ux * cvx + uy * cvy) / (cv || 1), going = smooth(0.8, 2.6, cv);
  // Square in his path, or across the front of it. A carrier standing or
  // turning is met square.
  const square = 1 + (smooth(-0.15, 0.4, front) - 1) * going;
  const tc = w2 > 1e-3 ? clamp((wx * rx + wy * ry) / w2, 0, 1.5) : 0;
  const miss = Math.hypot(rx - wx * tc, ry - wy * tc);
  const meets = Math.max(1 - smooth(2, 4.5, miss), 1 - smooth(1.6, 2.6, gap));
  const toward = v > 0.1 ? (vx * ux + vy * uy) / v : 0;
  o.gap = gap; o.closing = closing; o.eta = eta; o.front = front * going; o.square = square; o.meets = meets; o.toward = toward;

  const comes = smooth(0.4, 2.2, closing) * meets;
  // The breakdown: about a third of a second out, begun a little before.
  const soon = Math.max((1 - smooth(0.32, 0.7, eta)) * comes * (1 - smooth(8, 12, gap)), (1 - smooth(2.2, 4.2, gap)) * (0.55 + 0.45 * smooth(-1, 1, closing)));
  o.gather = soon * square;
  const gains = smooth(0.2, 1.5, closing);
  const grab = Math.max(1 - smooth(1.7 + 1.1 * gains, 2.7 + 2.0 * gains, gap), (1 - smooth(0.3, 0.75, eta)) * smooth(0.8, 2.5, closing) * meets * (1 - smooth(6, 9, gap)));
  o.reach = grab * (1 - square);
  // Thrown into the hit over the last fifth of a second.
  const sure = Math.max(1 - smooth(1.3, 2.8, miss), 1 - smooth(1.5, 2.4, gap));
  o.hit = Math.max((1 - smooth(0.04, 0.34, eta)) * smooth(0.3, 1.5, closing) * sure, (1 - smooth(1.05, 1.9, gap)) * smooth(-1.5, 0.2, closing));
  o.close = 1 - smooth(1.0, 3.2, gap);
  // From behind and only just gaining, he has to leave his feet for it.
  o.lunge = (1 - square) * smooth(3.5, 6.5, cv) * (1 - smooth(1.5, 4, closing)) * smooth(-0.2, -0.7, front);

  o.drive = smooth(2, 4.5, v) * smooth(-0.5, 0.2, toward) * (1 - smooth(FAR - 8, FAR, gap)) * (1 - Math.max(o.gather, 0.8 * o.reach, o.hit));
  // How much it matters that he gets there: near enough to make the play,
  // and more so with the carrier past him.
  const pace = smooth(0.4, 0.95, v / top);
  const hope = 1 - smooth(10, 26, gap), past = smooth(0.1, -0.6, front) * going;
  o.urge = clamp(0.15 + 0.55 * pace + 0.3 * hope * smooth(1, 4, closing + 2 * past) + 0.15 * past - 0.25 * (1 - hope), 0, 1);
  return o;
}

// The latest record of `list` for `id` begun by `t` and over no more than
// `after` seconds ago. A record without an end lasts `open` seconds.
export function recordOf(list, id, t, after = 0, open = 1) {
  if (!list || !list.length) return null;
  for (let i = list.length - 1; i >= 0; i--) {
    const r = list[i];
    if (!r || r.id !== id || !(r.t0 <= t)) continue;
    const end = Number.isFinite(r.t1) ? r.t1 : r.t0 + open;
    return t <= end + after ? r : null;
  }
  return null;
}

// How far into a recorded breakdown he is at `t`: 0..1.
export function breakdownShare(r, t) {
  if (!r) return 0;
  const len = Number.isFinite(r.t1) ? Math.max(0.1, r.t1 - r.t0) : 0.3;
  const u = t - r.t0;
  return smooth(-0.02, Math.min(0.12, len * 0.4), u) * (1 - smooth(len + 0.05, len + 0.3, u));
}

// Whether `id` is in the tackle `T` by `t`.
export function inTackle(T, id, t) {
  if (!T) return false;
  if (T.by === id) return true;
  const H = T.helpers;
  if (H && H.length) for (let i = 0; i < H.length; i++) {
    const h = H[i];
    if (h === id) return true;
    if (h && h.id === id && (!Number.isFinite(h.t) || t >= h.t)) return true;
  }
  return false;
}

// Whether a block holds him at `t`.
export function blocked(s, id, t) {
  const L = s.blocks;
  if (!L || !L.length) return false;
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (r && r.on === id && t >= r.t0 && (r.t1 == null || t <= r.t1)) return true;
  }
  return false;
}
