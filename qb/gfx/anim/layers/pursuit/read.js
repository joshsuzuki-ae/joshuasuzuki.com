// What a pursuer makes of the chase: how hard he goes, when he breaks
// down, and when he throws himself into the hit. Records the simulation
// writes (s.breakdowns, s.misses, s.tackle) lead where they exist; the
// paths of the two men stand in where they don't.
import { clamp, smooth } from "../../locomotion/math.js";
import { CONTACT } from "../../../../js/sim/contact.js";

export const FAR = 30; // yards off beyond which a chaser runs as he did
// Yards between the two when a tackle is made, on earlier and measured bodies.
const tuned = (k, or) => (CONTACT && CONTACT[k] > 0 ? CONTACT[k] : or);
const REACH = tuned("reach", 1.15), BREAK = tuned("breakAt", 6.5), CHASE = tuned("chase", 0.68);
export const touchOf = (body) => (body ? REACH : 0.9);
// Seconds a recorded miss lasts when its record gives no end.
export const MISS_FOR = tuned("missDown", 0.9);

export const createRead = () => ({ gap: 0, closing: 0, eta: 9, square: 0, front: 0, meets: 0, toward: 0, drive: 0, urge: 0, gather: 0, reach: 0, hit: 0, close: 0, lunge: 0 });

// `rx, ry` run from him to the carrier. `body`: the measured movement
// model, where chases run below top speed. Fills `o`.
export function readApproach(o, rx, ry, vx, vy, cvx, cvy, top = 9.5, body = false) {
  const TOUCH = touchOf(body), more = TOUCH - 0.9;
  const gap = Math.hypot(rx, ry) || 1e-3, ux = rx / gap, uy = ry / gap;
  const v = Math.hypot(vx, vy), cv = Math.hypot(cvx, cvy);
  const wx = vx - cvx, wy = vy - cvy, w2 = wx * wx + wy * wy;
  const closing = wx * ux + wy * uy;
  const left = Math.max(0, gap - TOUCH), eta = left / Math.max(closing, 0.8);
  const front = -(ux * cvx + uy * cvy) / (cv || 1), going = smooth(0.8, 2.6, cv);
  // Square in his path, or across the front of it. A carrier standing or
  // turning is met square.
  const square = 1 + (smooth(-0.15, 0.4, front) - 1) * going;
  const tc = w2 > 1e-3 ? clamp((wx * rx + wy * ry) / w2, 0, 1.5) : 0;
  const miss = Math.hypot(rx - wx * tc, ry - wy * tc);
  const meets = Math.max(1 - smooth(2, 4.5, miss), 1 - smooth(1.6 + more, 2.6 + more, gap));
  const toward = v > 0.1 ? (vx * ux + vy * uy) / v : 0;
  o.gap = gap; o.closing = closing; o.eta = eta; o.front = front * going; o.square = square; o.meets = meets; o.toward = toward;

  const comes = smooth(0.4, 2.2, closing) * meets;
  // He is down in the breakdown a third of a second out, so it begins
  // well before that.
  const soon = Math.max((1 - smooth(0.5, 0.95, eta)) * comes * (1 - smooth(9, 13, gap)), (1 - smooth(2.6 + more, 4.8 + more, gap)) * (0.55 + 0.45 * smooth(-1, 1, closing)));
  o.gather = soon * square;
  const gains = smooth(0.2, 1.5, closing);
  // Reaching while still strides off only looks hopeful.
  const grab = Math.max(1 - smooth(1.25 + more + 0.1 * gains, 1.75 + more + 0.25 * gains, gap), (1 - smooth(0.2, 0.5, eta)) * smooth(0.6, 2, closing) * meets * (1 - smooth(4, 6.5, gap)));
  o.reach = grab * (1 - square);
  // Thrown into the hit over the last third of a second. Meeting him
  // square, the pads are already coming down before that.
  const sure = Math.max(1 - smooth(1.3 + more, 2.8 + more, miss), 1 - smooth(1.5 + more, 2.4 + more, gap));
  const early = 0.1 * square;
  // A fast chaser who is no longer gaining throws himself at the legs
  // from a stride further off.
  // He may still be picking up speed as the carrier goes by.
  const leap = (1 - smooth(2.0, 2.6, gap)) * smooth(3.4, 4.6, v) * (1 - smooth(0.3, 1.4, closing)) * (1 - smooth(0.1, 0.5, front)) * going;
  o.hit = Math.max((1 - smooth(0.1 + early, 0.36 + 1.6 * early, eta)) * smooth(0.2, 1.0, closing) * sure, (1 - smooth(1.05 + more + early, 1.6 + more + 3 * early, gap)) * smooth(-1.5, 0.2, closing), leap);
  o.close = 1 - smooth(1.0 + more, 3.2 + more, gap);
  // From behind and only just gaining, he has to leave his feet for it.
  // Gaining on him, he only grabs and hangs on.
  o.lunge = Math.max(leap, 0.2 * (1 - square) * smooth(3.5, 6, cv) * (1 - smooth(1, 3, closing)) * smooth(-0.2, -0.7, front));

  o.drive = smooth(2, 4.5, v) * smooth(-0.5, 0.2, toward) * (1 - smooth(FAR - 8, FAR, gap)) * (1 - Math.max(o.gather, 0.8 * o.reach, o.hit));
  // How much it matters that he gets there. A man with a chance to make
  // the play, above all one chasing from behind, goes flat out; one
  // trailing well behind eases off.
  const pace = body ? smooth(CHASE * 0.7, CHASE * 1.25, v / top) : smooth(0.45, 0.9, v / top);
  const past = smooth(0.1, -0.6, front) * going;
  const hope = 1 - smooth(7 + 3 * (1 - past), 17 + 5 * (1 - past), gap);
  const chance = hope * (0.45 + 0.55 * smooth(-1.5, 3, closing + 1.5 * past));
  o.urge = clamp(0.05 + 0.3 * pace + 0.6 * chance + 0.15 * past * hope, 0, 1);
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

// How deep a recorded breakdown shows. The simulation may begin one
// several yards out: there he settles halfway, and sinks fully over the
// last half second.
export function breakdownDepth(o) {
  return Math.max(0.5 + 0.5 * (1 - smooth(0.55, 1.2, o.eta)), 1 - smooth(3.5, 6.5, o.gap)) * (1 - smooth(BREAK + 0.5, BREAK + 3.5, o.gap));
}

// The move the carrier made to beat the miss `r`, or null.
export function moveOf(list, r, who) {
  if (!list || !list.length) return null;
  for (let i = list.length - 1; i >= 0; i--) {
    const q = list[i];
    if (q && q.id === who && Math.abs(q.t0 - r.t0) < 0.4) return q;
  }
  return null;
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

// The block record that holds him at `t`, or null.
export function blockOn(s, id, t) {
  const L = s.blocks;
  if (!L || !L.length) return null;
  for (let i = L.length - 1; i >= 0; i--) {
    const r = L[i];
    if (r && r.on === id && t >= r.t0 && (r.t1 == null || t <= r.t1)) return r;
  }
  return null;
}
