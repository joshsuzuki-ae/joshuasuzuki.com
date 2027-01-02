// The quarterback going down, seen from his own helmet. His camera
// (fp/js/camera/down-fall.js) lays the fall out at contact and leaves it
// here, so that the renderer (gfx/anim/pairs/takedown/inside.js,
// gfx/camera/tackle-room.js) takes his body down with the camera and
// stands the man who hit him where that camera looks. Imports nothing.

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (k) => { const c = clamp(k, 0, 1); return c * c * (3 - 2 * c); };

// Seconds after the whistle that a sack is watched for: `settle` when the
// fall was played out in the struggle before it, `late` when there was no
// struggle and the whole fall follows the whistle.
export const SACK_AFTER = Object.freeze({ settle: 0.25, late: 0.6 });

// Seconds from contact until he lands, for a struggle `span` long.
export function landsIn(span, sack) {
  if (!(span > 0)) return sack ? 0.4 : 0.36;
  return sack ? clamp(span, 0.42, 0.8) : clamp(span, 0.45, 1.5);
}

// How far down he is `t` seconds after contact, 0..1, landing at `lands`.
// The hit gives at once. A long struggle is fought through first, sinking
// a little, and the way over takes its last part.
export function downBy(t, lands, sack) {
  if (!(t > 0)) return 0;
  if (t >= lands) return 1;
  const over = Math.min(lands, sack ? lands : 0.7);
  const fight = lands - over;
  // What the hit itself takes off him.
  const give = (fight > 0.05 ? 0.18 : 0.12) * smooth(t / 0.2);
  const worn = fight > 0.05 ? 0.1 * smooth(t / fight) : 0;
  const u = clamp((t - fight) / over, 0, 1);
  // Gathers speed going over and meets the turf moving.
  const fall = 0.55 * u * u + 0.45 * smooth(u);
  const pre = give + worn;
  return pre + (1 - pre) * fall;
}

// The rebound off the turf `t` seconds after landing, 0..1..0.
export function rebound(t) {
  if (!(t > 0) || t >= 0.3) return 0;
  const u = t / 0.3;
  return Math.sin(Math.PI * Math.sqrt(u)) * (1 - u) * 1.35;
}

const told = new WeakMap();
// `plan`: { t0, by, sack, lands, low, stand, yaw, toYaw, keep, bear, x, y, z, now }.
// `keep` is whether the man who hit him is held in the picture, on the
// bearing `bear` from the camera. x, y, z, now follow the camera.
export function tellFall(s, plan) {
  if (!s || !s.offense) return;
  if (plan) told.set(s.offense, plan);
  else told.delete(s.offense);
}
export function fallTold(s) {
  const p = s && s.offense ? told.get(s.offense) : null;
  if (!p) return null;
  const T = s.tackle;
  if (T) return T.t0 === p.t0 ? p : null;
  return p.t0 === null && s.phase === "dead" && s.t === p.at ? p : null;
}
