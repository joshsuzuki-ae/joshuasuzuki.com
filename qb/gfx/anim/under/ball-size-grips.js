// The grips the stand-in hands take on a true-size ball. Each is the
// carry's own grip (layers/eyes/ball-size-grips.js), shifted a little for
// the moment, so the fingers stay on the laces and the thumbs opposite.
import { onBall } from "../layers/eyes/clutch.js";
import { HOLD, STEADYING } from "../layers/eyes/ball-size-grips.js";
import { depthFor, fullness } from "../layers/eyes/ball-size-frame.js";

// `tip`: degrees the fingers lean further toward the tail. `back`: how
// much further back the wrist sits, in wrist-to-knuckle lengths.
// `slide`: along the nose in ball lengths. `round`: degrees round.
const shift = (g, sg, { tip = 0, back = 0, slide = 0, round = 0 } = {}) =>
  onBall({ ...g, at: g.at + slide, round: g.round + round, turn: g.turn - sg * tip, reach: g.reach + back });
const grip = (r, l) => ({ r: shift(HOLD, 1, r), l: shift(STEADYING, -1, l) });

export const GRIP = grip();
// Taking it from the center, and drawing it in.
export const TAKING = grip({ tip: 14, back: 0.2, slide: 0.04 }, { tip: 8, back: 0.1, slide: 0.03 });
export const DRAWING = grip({ tip: 12, back: 0.18, slide: 0.02 }, { tip: 8, back: 0.1 });
// Held out to the back, the hands drawn back a little so more leather shows.
export const OFFERING = grip({ tip: 14, back: 0.15, slide: 0.02 }, { tip: 10, back: 0.12, slide: 0.06, round: -8 });
export const OFFERING_RIGHT = grip({ tip: 12, back: 0.18, slide: 0.05 }, { tip: 10, back: 0.12, slide: 0.06 });

// Factor on the depth of the stand-in's holds. Their places were laid out
// a little nearer than the carry's, so they go out further to match.
export const underDepth = (size, L) => depthFor(size, L) * (1 + 0.06 * Math.min(1, fullness(size, L)));
