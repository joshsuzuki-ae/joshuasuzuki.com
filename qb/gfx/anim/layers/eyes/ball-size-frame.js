// How far from the eye the hands hold a ball of a given size. A true-size
// ball and the hands on it are moved out together, so that carried it
// covers little more of the picture than the smaller ball it replaced,
// and no more through the windup and release.
import { clamp, lerp } from "../../locomotion/math.js";

// Ball length over arm length that the framing was first laid out for,
// and the same for a true-size ball.
const LAID = 0.3606, TRUE = 0.4931;
// The depth factor motion.js gives every framed place.
const plain = (r) => 1 + 0.35 * Math.max(0, r / 0.29 - 1);
const BASE = plain(LAID);

// How far a ball `size` long, held by arms `L` long, has come from the
// size first laid out (0) to true size (1).
export const fullness = (size, L) => clamp((size / L - LAID) / (TRUE - LAID), 0, 1.5);

// How much further off a true-size ball is held than the first one. It
// is 1.37 times as long.
const CARRIED = 1.32, THROWN = 1.4;

// Factor on the depth of a hold. `thrown` runs 0..1 from the carry to
// full cock.
export function depthFor(size, L, thrown = 0) {
  const r = size / L;
  if (r <= LAID) return plain(r);
  return BASE * (1 + (lerp(CARRIED, THROWN, thrown) - 1) * fullness(size, L));
}

// The same for the stand-in hands under center, whose places were laid
// out for a factor of 1.
export const underDepth = (size, L) => depthFor(size, L) / (1 + (BASE - 1) * Math.min(1, fullness(size, L)));

// How high a release at height `up` is, 0 for a bullet to 1 for a lob.
const highOf = (up) => clamp((up - 0.2) / 0.32, 0, 1);
// Share of the extra depth full cock and a release take. Let go high,
// the arm has least to spare with the shoulder kept under the picture,
// and less still on an upright phone (`tall` 1). Such a throw is cocked
// a little nearer too, so the ball swells less on the way out.
export const cockFor = (up, tall = 0) => 1 - 0.5 * highOf(up) - tall * (0.4 + 1.2 * highOf(up));
export const thrownFor = (up, tall = 0) => 1 - 2.4 * highOf(up) ** 1.3 - tall * (1 + 0.2 * highOf(up));
// How far a high release comes down to stay in reach.
export const lowerFor = (K, up) => -0.1 * highOf(up) * K.full;
// Cocked, the shoulders come further out to the throwing side, the chest
// opens a little less and the throwing shoulder rides higher.
export function cockBody(K, o) {
  o.body[0] -= 0.15 * K.full * (1 - K.tall); o.body[2] += 0.1 * K.full * (1 - K.tall);
  o.twist += 0.2 * K.full; o.roll -= 0.15 * K.full;
}

// Fills in what frame K needs for its ball.
export function frameSize(K) {
  const { size, L } = K, was = plain(size / L);
  K.full = Math.min(1, fullness(size, L));
  K.far = depthFor(size, L) / was;
  K.thrown = depthFor(size, L, 1) / was;
  K.laid = BASE / was;
  return K;
}

// Moves a framed place out along its line of sight.
export function further(K, c, thrown = 0) {
  if (K.full > 0) {
    const k = lerp(K.far, K.thrown, thrown);
    c[0] *= k; c[1] *= k; c[2] *= k;
  }
  return c;
}

// Brings the shoulders out under a hold moved further off. `body` is in
// arm lengths.
export function follow(K, body, c, thrown = 0) {
  if (K.full > 0) {
    const d = (1 - K.laid / lerp(K.far, K.thrown, thrown)) / K.L;
    body[0] += c[0] * d * 0.8; body[1] += Math.min(0, c[1] * d); body[2] += c[2] * d;
  }
  return body;
}

// The takeback of a true-size ball keeps the path it had on screen and
// only goes out along the line of sight, early, so it does not swell.
// `a` and `b`: where it starts and where it is cocked, with `thrown`.
// `up`, `out`, `dip` and `sag` shape the path as motion.js lays it.
export function drawnOut(K, c, a, b, thrown, up, out, dip, sag) {
  const ka = K.far / K.laid, kb = lerp(K.far, K.thrown, thrown) / K.laid;
  const k = lerp(ka, kb, 1 - (1 - out) ** 2);
  for (let i = 0; i < 3; i++) c[i] = lerp(a[i] / ka, b[i] / kb, i ? up : out) + (i === 2 ? 0.03 * K.L * dip : 0);
  for (let i = 0; i < 3; i++) c[i] = (c[i] - K.up[i] * sag * K.L * dip) * k;
  return c;
}

// Brings a whole hold in along the line of sight, giving up `tight` of
// the carry's extra depth (ball-size-mesh.js).
export function keepIn(K, o, tight) {
  if (K.full > 0 && tight > 0) {
    const k = lerp(1, K.laid / K.far, tight), c = o.c, d = (k - 1) / K.L;
    o.body[0] += c[0] * d * 0.8; o.body[1] += Math.min(0, c[1]) * d; o.body[2] += c[2] * d;
    c[0] *= k; c[1] *= k; c[2] *= k;
  }
}
