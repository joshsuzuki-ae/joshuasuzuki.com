// The ways a pass is caught, and which one a given arrival calls for.
// Lengths are in arm lengths (shoulder to wrist) from the point between
// the shoulders, in the chest's level frame: x to his left, y up, z ahead.
import { clamp } from "../../locomotion/math.js";

// at: [x toward the side the ball comes from, y, z] where he likes to
//   meet it. y only steers how tall he stands.
// open: share of the angle to the passer his chest takes; turn: most his
//   hips take of it (radians at a run); twist: most his back takes.
// pitch: forward lean of the chest; roll: lean toward that side.
// hop: height of a jump, in rig units.
// hand: { out, along } for the left hand; `out` runs from the ball's
//   middle to the palm, `along` the way the fingers point. The right
//   hand mirrors it unless `far` gives the hand across the body its own.
// elbow: where the left elbow points.
// ready: where the hands wait before they go out.
// lead: seconds before contact the hands leave the running swing.
// give: how far the hands ride with the ball; secure: seconds until it is
//   at the body; keep: seconds held in both hands before the tuck; hold:
//   where it is secured.
// sink: most he lowers his hips to meet it, in leg lengths (0.16).
// dip: how far under its path the ball is carried on the way in; fold:
//   how far he bends over it then.
// height: [low, high] yards he likes to take it at when the simulation
//   lands every throw of a kind at one height and the drawn ball bends
//   in to meet his hands.
export const STYLES = {
  // Thumbs together behind the ball, fingers up and in.
  high: {
    at: [0.08, 0.12, 0.76], open: 0.8, turn: 1.0, twist: 0.88, pitch: 0.06, roll: 0, hop: 0,
    hand: { out: [0.94, -0.18, -0.28], along: [-0.12, 0.95, 0.28] },
    elbow: [0.75, -0.65, 0.05], ready: [0, -0.4, 0.45], spread: 0.08,
    lead: 0.37, give: 0.18, secure: 0.32, keep: 0.32, hold: [-0.12, -0.32, 0.4], height: [1.5, 1.8],
  },
  // Pinkies together under it, fingers out and down.
  low: {
    at: [0, -0.4, 0.66], open: 0.78, turn: 0.95, twist: 0.88, pitch: -0.04, roll: 0, hop: 0,
    hand: { out: [0.7, -0.68, -0.2], along: [-0.28, -0.12, 0.95] },
    elbow: [0.2, -0.95, -0.2], ready: [0, -0.7, 0.55], spread: 0.08,
    lead: 0.37, give: 0.16, secure: 0.28, keep: 0.31, hold: [-0.1, -0.4, 0.4], dip: 0.18, fold: 0.2, height: [1.22, 1.36],
  },
  // Over the shoulder at a run, dropping into a basket held out to the
  // ball's side. Most such balls are taken higher (OVER, below).
  basket: {
    at: [0.4, -0.2, 0.72], open: 0.3, turn: 0.45, twist: 0.72, pitch: 0.02, roll: -0.1, hop: 0,
    hand: { out: [0.86, -0.5, -0.08], along: [-0.12, 0.05, 0.99] },
    elbow: [0.35, -0.92, -0.15], ready: [0.25, -0.5, 0.5], spread: 0.08,
    lead: 0.4, give: 0.12, secure: 0.3, keep: 0.31, hold: [-0.1, -0.34, 0.4], height: [1.4, 1.52],
  },
  // Back across the body for a ball thrown behind him.
  back: {
    at: [0.85, -0.15, 0.55], open: 0.75, turn: 1.05, twist: 0.84, pitch: 0.02, roll: 0.28, hop: 0,
    hand: { out: [0.9, -0.35, -0.25], along: [-0.1, 0.35, 0.93] },
    far: { out: [0.8, -0.5, -0.3], along: [-0.5, 0.15, 0.85] },
    elbow: [0.7, -0.7, -0.1], ready: [-0.05, -0.5, 0.5], spread: 0.09,
    lead: 0.37, give: 0.14, secure: 0.33, keep: 0.33, hold: [-0.1, -0.35, 0.4], fold: 0.16, height: [1.35, 1.65],
  },
  // Up at its highest point, arms long.
  point: {
    at: [0.05, 0.72, 0.66], open: 0.9, turn: 1.2, twist: 0.88, pitch: -0.04, roll: 0, hop: 0.18,
    hand: { out: [0.95, -0.12, -0.26], along: [-0.08, 0.97, 0.22] },
    elbow: [0.8, -0.35, 0.45], ready: [0, -0.2, 0.5], spread: 0.08,
    lead: 0.37, give: 0.12, secure: 0.4, keep: 0.38, hold: [-0.1, -0.32, 0.4], height: [2.0, 2.15], sink: 0,
  },
  // Down under a ball at his knees.
  scoop: {
    at: [0, -0.7, 0.82], open: 0.8, turn: 0.95, twist: 0.85, pitch: 0.5, roll: 0, hop: 0,
    hand: { out: [0.62, -0.76, -0.18], along: [-0.3, -0.25, 0.92] },
    elbow: [0.45, -0.85, -0.3], ready: [0, -0.9, 0.55], spread: 0.08,
    lead: 0.38, give: 0.18, secure: 0.34, keep: 0.34, hold: [-0.1, -0.45, 0.42], dip: 0.5, fold: 0.4, height: [1.08, 1.15], sink: 0.2,
  },
  // Through traffic: strong hands, elbows wide, ripped in and covered.
  contest: {
    at: [0.14, 0.32, 0.68], open: 0.9, turn: 1.1, twist: 0.88, pitch: 0.08, roll: 0.1, hop: 0.14,
    hand: { out: [0.95, -0.18, -0.25], along: [-0.12, 0.85, 0.5] },
    elbow: [0.95, -0.3, 0.1], ready: [0, -0.3, 0.48], spread: 0.09,
    lead: 0.33, give: 0.08, secure: 0.3, keep: 0.41, hold: [-0.1, -0.36, 0.38], fold: 0.26, height: [1.7, 1.88],
  },
  // A defender's near hand chopped through the catch point.
  swat: {
    at: [0.3, 0.1, 0.8], open: 0.6, turn: 0.8, twist: 0.8, pitch: 0.28, roll: 0.12, hop: 0,
    hand: { out: [0.35, 0.75, -0.55], along: [-0.1, -0.45, 0.88] },
    elbow: [0.8, -0.2, -0.5], ready: [0.35, 0.35, 0.3], spread: 0,
    lead: 0.33, give: 0.1, secure: 0.3, keep: 0.3, hold: [-0.08, -0.34, 0.43],
  },
};

// Over the shoulder as it is usually taken: up beside and just ahead of
// the helmet, fingers up, palms turned back to the ball. It keeps the
// `basket` name, which others group over-the-shoulder catches by.
export const OVER = {
  at: [0.4, 0.52, 0.88], open: 0.4, turn: 0.5, twist: 0.9, pitch: 0.05, roll: 0.06, hop: 0,
  hand: { out: [0.92, -0.3, -0.22], along: [-0.12, 0.72, 0.68] },
  far: { out: [0.85, -0.45, -0.25], along: [-0.3, 0.62, 0.72] },
  elbow: [0.6, -0.8, 0.1], ready: [0.3, -0.35, 0.55], spread: 0.08,
  lead: 0.41, give: 0.1, secure: 0.42, keep: 0.36, hold: [-0.1, -0.34, 0.4], height: [1.85, 2.05], sink: 0.04,
};

// g: what is known of the arrival.
//   up     ball above his usual shoulder height, in arm lengths
//   along  yards the throw carried past its aim (short is negative)
//   lead   yards the ball comes down ahead of him along his run
//   stray  yards the throw strayed along his run
//   speed  his speed on arrival; src angle to the passer off his line
//   foe    yards to the nearest defender seen; T flight time; flip a short toss
//   lifts  whether he can take the ball higher than its arc
//   true   whether the simulation chose this throw's own height
export function choose(g) {
  const run = g.speed > 4.2, a = Math.abs(g.src);
  if (g.true) return chooseTrue(g, run, a);
  // The simulation lands every throw of a kind at one height. A throw
  // that falls short is played as the lower ball it would be, one that
  // sails as the higher when he is free to take it higher.
  const lift = g.up + 0.4 * clamp(g.along, -1.5, 1.5) + (g.flip ? -0.5 : 0);
  const behind = run && g.T > 0.35 && (g.lead < -0.2 || g.stray < -0.7 || (g.lead < 0.05 && g.stray < -0.4));
  const over = run && a > 2.05 && g.T > 0.8;
  if (g.up < -0.75) return "scoop";
  if (g.foe < 1.5 && !g.flip) {
    if (over && g.up < 0.5 && g.foe > 0.9 && !behind) return "basket";
    return g.up > 0.5 || (g.lifts && g.up > 0.05 && g.T > 1.2 && g.along > -0.3) ? "point" : "contest";
  }
  if (behind && a > 0.9 && g.up < 0.6) return "back";
  if (over) return g.up > 0.55 && (g.along < 0 || g.lead < 0.15) ? "point" : "basket";
  if (g.up > 0.5 || (g.lifts && g.up > 0.05 && lift > 0.2 && g.T > 0.6)) return "point";
  if (lift < -0.55 && g.T > 0.3) return "scoop";
  if (lift < -0.25 || g.flip) return "low";
  return "high";
}

// The same when the height is the throw's own (about 1.3 to 2.0 yards).
function chooseTrue(g, run, a) {
  // (Here he adjusts to a short throw on the way, so only one still
  // behind him as it arrives is reached back for.)
  const behind = run && g.T > 0.35 && (g.lead < -0.3 || (g.lead < -0.15 && g.stray < -1));
  const over = run && a > 2.05 && g.T > 0.8;
  if (g.up < -0.75) return "scoop";
  if (g.foe < 1.35 && !g.flip) {
    if (over && g.up < 0.75 && g.foe > 0.9 && !behind) return "basket";
    return g.up > 0.45 ? "point" : "contest";
  }
  if (behind && a > 0.9 && g.up < 0.6) return "back";
  if (over) return g.up > 0.75 || (g.up > 0.55 && g.along < 0 && g.lead < 0.15) ? "point" : "basket";
  if (g.up > 0.55) return "point";
  if (g.up < -0.22 || g.flip) return "low";
  return "high";
}

// Whether an over-the-shoulder ball is taken beside the helmet. About
// three in four are; one that comes in low drops into the basket.
// `dice` 0..1 is fixed for the throw.
export function overHigh(g, dice) {
  if (g.true) {
    // The lowest throws drop into the basket; of the rest most go high.
    if (!g.lifts) return g.up > 0.15;
    return g.up > -0.36 && (g.up > 0.25 || dice < 0.55 + 0.8 * clamp(g.up + 0.2, 0, 0.45));
  }
  if (!g.lifts) return g.up > 0.3;
  if (g.up > 0.5) return true;
  return dice < (g.along < -0.4 ? 0.4 : 0.75);
}

// The height, in yards at true size, he takes a ball of the fixed kind
// at. `z` is where the arc ends; `dice` 0..1 is fixed for the throw.
export function heightFor(S, z, g, dice) {
  if (!S.height) return z;
  if (g.true) return followHeight(S, z);
  const u = clamp(dice * 0.75 + 0.125 + 0.2 * clamp(g.along, -1.2, 1.2), 0, 1);
  return S.height[0] + (S.height[1] - S.height[0]) * u;
}

// A throw with a height of its own keeps it, higher throws staying higher.
// The simulation draws that height alike for every kind of catch, so the
// kinds taken up high on tape meet it a little above where the arc ends.
function followHeight(S, z) {
  if (S === OVER) return Math.max(z, Math.min(z + 0.36, 1.9 + 0.5 * (z - 1.6)));
  if (S === STYLES.basket) return Math.min(z, Math.max(z - 0.2, 1.5 + 0.4 * (z - 1.55)));
  if (S === STYLES.point) return Math.max(z, Math.min(z + 0.2, 2.15));
  if (S === STYLES.contest) return Math.max(z, Math.min(z + 0.16, 1.72 + 0.6 * (z - 1.55)));
  return z;
}
