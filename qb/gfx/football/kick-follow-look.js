// How a kicked ball is drawn so the eye can follow it across the stands.
import { clamp, smooth } from "./flight.js";

// Drawn length as a share of the picture's height. A kick at the posts
// is seen nearly end on, so it is drawn a little larger.
const SHARE = 0.048, SHARE_PUNT = 0.042;
// The readability help stays full on a ball drawn this large.
export const LOOK = Object.freeze({ share: 0.03, glow: 1.7, rim: 2.2 });
export const TRAIL = Object.freeze({
  back: 0.9, // most seconds of flight it covers
  tune: Object.freeze({ gain: 1.35, bright: 1.6, width: 0.8, tail: 0.25, coreFar: 0.95, fall: 1.3, endOn: 0.8, soft: [0.45, 0.45], fade: [0.1, 0.1] }),
});
// Seconds of flight the trail covers: less on a short kick.
export const trailBack = (K) => (K.low ? 0.15 : Math.min(TRAIL.back, 0.5 * K.land));
// Share of the way back along the trail at ribbon point u (1 at the ball).
// Spreading the far points keeps more of its length strong.
export const trailAt = (u) => Math.pow(1 - u, 1.5);

// `per`: yards the picture's height spans at the ball's distance.
export function shareOf(K, t, per, least, narrow) {
  // A little smaller beside the posts, so it reads against them.
  const share = (K.posts ? SHARE * (1 - 0.18 * smooth((t / K.land - 0.5) / 0.5)) : SHARE_PUNT) * (narrow ? 0.75 : 1);
  return clamp(per * share, least, K.posts ? 3 : 3.4);
}
