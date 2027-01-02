// How each kind of run block is played. Angles in radians, lengths in
// rest units.
//   lean, leanB     torso lean of blocker and defender
//   knee            knee flexion aimed for, degrees
//   gap             room between the drawn surfaces of the two trunks
//   half            how far the blocker sits off the defender's middle
//   turn            how far his shoulders turn toward the play side
//   back            how far behind his hips his feet work
//   stag, width     his base
//   churn, churnB   how steadily the feet keep moving
//   dur, lift       a step's time in the air and height
//   hit             strength of the strike
//   fight           size of the exchanges
//   stage           how far the defender is shown to the quarterback's eyes
//   push            ground the blocker takes after contact
//   square          how firmly the pair keeps facing downfield
import { MOVES, POOLS } from "./fight/moves.js";

export const TECH = {
  drive: { lean: 0.49, leanB: 0.53, knee: 58, gap: 0.075, half: 0.24, turn: 0, back: 0.21, stag: 0.1, width: 0.35, churn: 1, churnB: 0.9, dur: 0.17, lift: 0.15, hit: 1, fight: 1, stage: 1, push: 0.16, square: 0.6, cross: false },
  zone: { lean: 0.49, leanB: 0.53, knee: 57, gap: 0.075, half: 0.24, turn: 0.4, back: 0.21, stag: 0.1, width: 0.33, churn: 1, churnB: 0.85, dur: 0.18, lift: 0.15, hit: 1, fight: 1, stage: 1, push: 0.12, square: 0.6, cross: true },
  reach: { lean: 0.48, leanB: 0.53, knee: 51, gap: 0.075, half: 0.25, turn: 0.7, back: 0.2, stag: 0.1, width: 0.3, churn: 1, churnB: 0.85, dur: 0.18, lift: 0.14, hit: 0.9, fight: 0.9, stage: 0.8, push: 0.08, square: 0.55, cross: true },
  down: { lean: 0.50, leanB: 0.53, knee: 58, gap: 0.075, half: 0.24, turn: 0.25, back: 0.21, stag: 0.1, width: 0.35, churn: 1, churnB: 0.9, dur: 0.17, lift: 0.15, hit: 1.1, fight: 1, stage: 0.9, push: 0.16, square: 0.4, cross: false },
  double: { lean: 0.50, leanB: 0.54, knee: 58, gap: 0.075, half: 0.24, turn: 0, back: 0.21, stag: 0.1, width: 0.28, churn: 1, churnB: 0.8, dur: 0.18, lift: 0.15, hit: 1, fight: 0.9, stage: 0.6, push: 0.16, square: 0.7, cross: false },
  kick: { lean: 0.51, leanB: 0.54, knee: 58, gap: 0.075, half: 0.25, turn: 0, back: 0.22, stag: 0.11, width: 0.33, churn: 1, churnB: 0.85, dur: 0.18, lift: 0.15, hit: 1.3, fight: 1, stage: 0.6, push: 0.2, square: 0.1, cross: false },
  climb: { lean: 0.47, leanB: 0.52, knee: 57, gap: 0.075, half: 0.24, turn: 0.1, back: 0.21, stag: 0.1, width: 0.32, churn: 1, churnB: 0.85, dur: 0.18, lift: 0.14, hit: 1.15, fight: 1.05, stage: 0.8, push: 0.14, square: 0.3, cross: false },
  stalk: { lean: 0.39, leanB: 0.46, knee: 56, gap: 0.12, half: 0.32, turn: 0, back: 0.19, stag: 0.1, width: 0.33, churn: 1, churnB: 0.9, dur: 0.18, lift: 0.13, hit: 1, fight: 1, stage: 0.5, push: 0.06, square: 0, cross: false },
  screen: { lean: 0.47, leanB: 0.52, knee: 57, gap: 0.075, half: 0.24, turn: 0.1, back: 0.2, stag: 0.1, width: 0.33, churn: 1, churnB: 0.85, dur: 0.18, lift: 0.13, hit: 1.25, fight: 1.05, stage: 0.6, push: 0.14, square: 0.1, cross: false },
  draw: { lean: 0.47, leanB: 0.54, knee: 56, gap: 0.075, half: 0.24, turn: 0, back: 0.21, stag: 0.1, width: 0.33, churn: 0.9, churnB: 0.85, dur: 0.18, lift: 0.14, hit: 0.9, fight: 1, stage: 1, push: 0.04, square: 0.5, cross: false },
};

// The exchanges of a held block and which each technique uses.
export const BEATS = MOVES;
export { POOLS };

// Steps a second of two men driving one defender, counted from the snap.
export const BEAT = 4.5;
