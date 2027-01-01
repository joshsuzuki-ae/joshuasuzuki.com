// How each kind of run block is played. Angles in radians, lengths in
// rest units.
//   lean, leanB     torso lean of blocker and defender
//   knee            knee flexion aimed for, degrees
//   gap             shoulder to shoulder, for two linemen
//   half            how far the blocker sits off the defender's middle
//   turn            how far his shoulders turn toward the play side
//   back            how far behind his hips his feet work
//   stag, width     his base
//   churn, churnB   how steadily the feet keep moving
//   dur, lift       a step's time in the air and height
//   hit             strength of the strike
//   lock            how far the defender extends his arms after it
//   push            ground the blocker takes after contact
//   square          how firmly the pair keeps facing downfield
//   mirror          sideways give and take
export const TECH = {
  drive: { lean: 0.72, leanB: 0.67, knee: 59, gap: 0.47, half: 0.4, turn: 0, back: 0.14, stag: 0.07, width: 0.27, churn: 1, churnB: 0.85, dur: 0.18, lift: 0.16, hit: 1, lock: 0.15, push: 0.12, square: 0.6, mirror: 0.03, cross: false },
  zone: { lean: 0.72, leanB: 0.67, knee: 58, gap: 0.48, half: 0.38, turn: 0.5, back: 0.14, stag: 0.08, width: 0.24, churn: 1, churnB: 0.7, dur: 0.2, lift: 0.15, hit: 0.9, lock: 0.25, push: 0.08, square: 0.6, mirror: 0.04, cross: true },
  reach: { lean: 0.68, leanB: 0.67, knee: 56, gap: 0.49, half: 0.38, turn: 0.95, back: 0.14, stag: 0.08, width: 0.22, churn: 1, churnB: 0.75, dur: 0.19, lift: 0.14, hit: 0.8, lock: 0.3, push: 0.05, square: 0.55, mirror: 0.04, cross: true },
  down: { lean: 0.72, leanB: 0.67, knee: 59, gap: 0.47, half: 0.4, turn: 0.3, back: 0.14, stag: 0.07, width: 0.27, churn: 1, churnB: 0.85, dur: 0.18, lift: 0.16, hit: 1.1, lock: 0.15, push: 0.12, square: 0.4, mirror: 0.03, cross: false },
  double: { lean: 0.72, leanB: 0.68, knee: 59, gap: 0.47, half: 0.32, turn: 0, back: 0.14, stag: 0.08, width: 0.21, churn: 1, churnB: 0.6, dur: 0.2, lift: 0.15, hit: 1, lock: 0.1, push: 0.12, square: 0.7, mirror: 0.02, cross: false },
  kick: { lean: 0.73, leanB: 0.68, knee: 59, gap: 0.48, half: 0.4, turn: 0, back: 0.16, stag: 0.1, width: 0.24, churn: 1, churnB: 0.75, dur: 0.19, lift: 0.15, hit: 1.6, lock: 0.15, push: 0.18, square: 0.1, mirror: 0.03, cross: false },
  climb: { lean: 0.68, leanB: 0.64, knee: 59, gap: 0.53, half: 0.38, turn: 0.1, back: 0.14, stag: 0.1, width: 0.23, churn: 0.9, churnB: 0.7, dur: 0.19, lift: 0.14, hit: 1.1, lock: 0.2, push: 0.1, square: 0.3, mirror: 0.06, cross: false },
  stalk: { lean: 0.52, leanB: 0.54, knee: 56, gap: 0.62, half: 0.16, turn: 0, back: 0.14, stag: 0.08, width: 0.26, churn: 0.9, churnB: 0.85, dur: 0.19, lift: 0.09, hit: 0.7, lock: 0.7, push: 0.04, square: 0, mirror: 0.12, cross: false },
  screen: { lean: 0.66, leanB: 0.62, knee: 58, gap: 0.46, half: 0.34, turn: 0.1, back: 0.14, stag: 0.1, width: 0.24, churn: 0.95, churnB: 0.75, dur: 0.19, lift: 0.12, hit: 1.3, lock: 0.4, push: 0.12, square: 0.1, mirror: 0.06, cross: false },
  draw: { lean: 0.62, leanB: 0.68, knee: 56, gap: 0.55, half: 0.34, turn: 0, back: 0.14, stag: 0.1, width: 0.25, churn: 0.8, churnB: 0.75, dur: 0.2, lift: 0.11, hit: 0.7, lock: 0.4, push: 0, square: 0.5, mirror: 0.05, cross: false },
};

// Beats of a held block. Each is a pulse over `dur` seconds.
//   surge   along the line between them (+ toward the defender)
//   sway    across it
//   open    extra room between them
//   twist   turning of the pair
//   a, b    [lean, knee, turn, roll] added to each man
//   hand    which of the defender's hands works, and how
export const BEATS = {
  drive: { dur: 0.6, surge: 0.1, sway: 0.02, open: -0.04, twist: 0.08, a: [0.05, 4, 0.1, 0.04], b: [-0.03, -3, 0.1, -0.04] },
  fit: { dur: 0.45, surge: 0.05, sway: 0.05, open: -0.02, twist: 0.14, a: [0.04, 3, 0.22, 0.08], b: [0, 0, 0.12, -0.06], refit: true },
  lock: { dur: 0.7, surge: -0.03, sway: 0, open: 0.06, twist: 0.05, a: [-0.04, -3, 0, 0], b: [0.02, 2, 0.08, 0.03] },
  press: { dur: 0.6, surge: -0.1, sway: 0.03, open: -0.04, twist: 0.1, a: [-0.05, -3, 0.1, -0.05], b: [0.1, 6, 0.12, 0.05] },
  peek: { dur: 0.65, surge: -0.02, sway: 0.1, open: 0.05, twist: 0.2, a: [0, 2, 0.15, 0.06], b: [0.04, 3, 0.3, 0.16] },
  club: { dur: 0.5, surge: -0.04, sway: 0.06, open: 0.04, twist: 0.14, a: [0.06, 3, 0.2, 0.08], b: [0.06, 2, -0.3, -0.1], hand: "club" },
  tug: { dur: 0.55, surge: 0.08, sway: 0.08, open: 0, twist: 0.26, a: [0.14, 2, 0.25, 0.1], b: [-0.06, 2, 0.35, -0.08], hand: "tug" },
  mirror: { dur: 0.6, surge: 0, sway: 0.16, open: 0.02, twist: 0.06, a: [0.02, 4, 0.08, 0.1], b: [0.03, 4, 0.12, 0.12] },
};

export const POOLS = {
  drive: ["drive", "drive", "fit", "press", "peek"],
  zone: ["drive", "fit", "lock", "peek", "press", "club"],
  reach: ["fit", "lock", "peek", "drive", "club"],
  down: ["drive", "drive", "fit", "press", "peek"],
  double: ["drive", "drive", "fit", "press"],
  kick: ["drive", "drive", "press", "fit", "tug"],
  climb: ["drive", "drive", "peek", "club", "tug", "fit"],
  stalk: ["mirror", "mirror", "lock", "fit", "club"],
  screen: ["drive", "fit", "lock", "mirror", "club"],
  draw: ["lock", "fit", "peek", "press"],
};

// Steps a second of two men driving one defender, counted from the snap.
export const BEAT = 4.5;
