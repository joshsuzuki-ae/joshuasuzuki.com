// The grips the stand-in hands take on a true-size ball. Each is the
// carry's own grip (layers/eyes/ball-size-grips.js), shifted a little for
// the moment, so the fingers stay on the laces and the thumbs opposite.
import { onBall } from "../layers/eyes/clutch.js";
import { HOLD, STEADYING } from "../layers/eyes/ball-size-grips.js";

// `tip`: degrees the fingers lean further toward the tail. `back`: how
// much further back the wrist sits, in wrist-to-knuckle lengths.
// `slide`: along the nose in ball lengths. `round`: degrees round.
const shift = (g, sg, { tip = 0, back = 0, slide = 0, round = 0 } = {}) =>
  onBall({ ...g, at: g.at + slide, round: g.round + round, turn: g.turn - sg * tip, reach: g.reach + back });
const grip = (r, l) => ({ r: shift(HOLD, 1, r), l: shift(STEADYING, -1, l) });

export const GRIP = grip();
// Taking it from the center, and drawing it in.
export const TAKING = grip({ tip: 6, back: 0.1, slide: 0.03, round: -3 }, { tip: 6, back: 0.06, slide: 0.03 });
export const DRAWING = grip({ tip: 5, back: 0.08, slide: 0.02, round: -2 }, { tip: 5, back: 0.06 });
// Held out to the back, the hands drawn back a little so more leather shows.
export const OFFERING = grip({ tip: 6, back: 0.1, slide: 0.03, round: -3 }, { tip: 8, back: 0.1, slide: 0.05, round: -4 });
export const OFFERING_RIGHT = grip({ tip: 6, back: 0.12, slide: 0.04, round: -4 }, { tip: 8, back: 0.1, slide: 0.05 });
