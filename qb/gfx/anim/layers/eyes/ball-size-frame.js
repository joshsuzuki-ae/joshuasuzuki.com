// How far from the eye the hands hold a ball of a given size, so that a
// true-size ball reads clearly without crowding the field or the controls.
import { clamp } from "../../locomotion/math.js";

// Ball length over arm length that the framing was first laid out for,
// and the same for a true-size ball.
const LAID = 0.36, TRUE = 0.493;
const BASE = 1 + 0.35 * (LAID / 0.29 - 1);

// How far a ball `size` long, held by arms `L` long, has come from the
// size first laid out (0) to true size (1).
export const fullness = (size, L) => clamp((size / L - LAID) / (TRUE - LAID), 0, 1.5);

// What each share of the way to true size adds to the depth. Carried,
// over half the growth shows; drawn back and thrown, about a third.
const CARRIED = 0.12, THROWN = 0.22;

// Factor on every framed depth. `thrown` runs 0..1 from the carry to
// full cock.
export function depthFor(size, L, thrown = 0) {
  const r = size / L;
  if (r <= LAID) return 1 + 0.35 * Math.max(0, r / 0.29 - 1);
  const k = fullness(size, L);
  return BASE * (1 + (CARRIED + (THROWN - CARRIED) * thrown) * k);
}

// Share of that extra depth a throw takes: less the higher it is let go,
// where the arm has least to spare.
export const thrownFor = (up) => 1 - 0.6 * clamp((up - 0.2) / 0.3, 0, 1);
