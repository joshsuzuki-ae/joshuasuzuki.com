// The glide from the live film camera into the replay's held end spot.
import { clamp, smooth, wrap, tanHalf } from "./replay-tape.js";
import { copy, mix } from "./replay-mix.js";

// Seconds, yards a second at its fastest, seconds the end spot stays up
// after it, and the furthest move and largest change of size it will make.
export const GLIDE_IN = Object.freeze({ time: 0.8, most: 1.3, pace: 22, rest: 0.35, far: 26, zoom: 2.2, tip: 0.2 });

// How large a yard at (x, y) looks to camera c.
const scaleAt = (c, x, y) => 1 / (Math.max(1, Math.hypot(x - c.x, y - c.y, 1 - c.z)) * tanHalf(c.fov));

// The glide from the live film camera `a` to the replay's `b`, or null when
// the two are different shots and should be cut between. (x, y) is where
// the subject ends. `more` is { before, play, shape }: `before` holds the
// live camera as last seen, with `speed` ({ x, y, z, pitch, fov } a second).
export function glideIn(a, b, x, y, more = null) {
  const G = GLIDE_IN;
  const far = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
  const zoom = scaleAt(b, x, y) / scaleAt(a, x, y);
  if (!(far < G.far) || Math.abs(a.pitch - b.pitch) > G.tip || Math.abs(wrap(a.yaw - b.yaw)) > 0.1 || !(zoom < G.zoom && zoom > 1 / G.zoom)) return null;
  return { from: copy(a, {}), T: clamp((1.6 * far) / G.pace, G.time, G.most), t: 0, shown: {}, aspect: more && more.shape ? more.shape.aspect : 0 };
}
// Sets off promptly, with the bar coming up, and settles gently.
const arrive = (k) => {
  const c = clamp(k, 0, 1);
  return smooth(1 - (1 - c) ** 1.25);
};

// Whether a glide may begin on the replay's first frame. `t` is the tape
// second shown and `lp` the loop, or null while the play is graded.
export const mayGlide = (play, t, lp, shape) => !shape.calm && t > play.len - 0.25 && !(lp && (lp.paused || !(lp.hold > 0)));

// Moves a glide on by `dt` and writes its camera into `pose`, which holds
// the replay's own. False once it has landed. While the replay is paused
// the camera stays exactly where it was, even if the framing it was bound
// for shifts. Only a resized picture (`aspect`) is framed anew.
export function glideOn(glide, pose, lp, dt, fresh, aspect = glide.aspect) {
  const still = !fresh && !!lp && !!lp.paused;
  if (still && Math.abs(aspect - glide.aspect) <= 0.002 && glide.shown.x !== undefined) {
    Object.assign(pose, glide.shown);
    return true;
  }
  glide.aspect = aspect;
  if (!fresh && !still) glide.t += Math.max(0, dt);
  // The end spot stays up long enough to be seen once the glide lands.
  if (lp && lp.hold > 0) lp.hold = Math.max(lp.hold, glide.T - glide.t + GLIDE_IN.rest);
  if (glide.t >= glide.T) return false;
  mix(glide.from, pose, arrive(glide.t / glide.T), pose);
  copy(pose, glide.shown);
  glide.shown.fx = pose.fx;
  glide.shown.fy = pose.fy;
  return true;
}

// Notes how fast the live camera `cam` was moving when last seen.
const MOVES = ["x", "y", "z", "pitch", "fov"];
export function noteSpeed(before, cam, same, dt) {
  for (const k of MOVES) before.speed[k] = same && dt > 0 ? (cam[k] - before.cam[k]) / dt : 0;
}
