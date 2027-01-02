// The exchanges of a held run block. Each throws the pair into a new
// stance in `hit` seconds and leaves it there until the next, so the two
// never settle back into one pose. Lengths in rest units, angles in
// radians, knees in degrees.
//
//   surge   along the line between them (+ toward the defender)
//   sway    across it, toward the exchange's side
//   slip    the defender further out past the blocker
//   twist   turning of the pair
//   open    extra room between the trunks
//   a, b    [lean, knee, turn, roll] of blocker and defender. `turn` goes
//           the way `twist` does and `roll` leans toward `sway`.
//   hand    [blocker's move, defender's move] (see hands.js)
//   then    a second stance `at` seconds in: the answer to the first
export const MOVES = {
  // The blocker fires through him and the defender's pads pop up.
  shove: { dur: 0.46, hit: 0.15, surge: 0.34, sway: 0.10, slip: -0.06, twist: 0.10, open: -0.07, a: [0.3, 10, 0.1, 0.1], b: [-0.27, -7, -0.15, 0.17], hand: ["punch", "ride"] },
  // The defender drives back through.
  press: { dur: 0.48, hit: 0.16, surge: -0.32, sway: -0.12, slip: 0.02, twist: -0.12, open: -0.06, a: [-0.14, -5, -0.2, -0.14], b: [0.29, 10, 0.15, -0.12], hand: ["ride", "punch"] },
  // The defender locks out to read, then the blocker collapses back in.
  lock: { dur: 0.62, hit: 0.14, surge: -0.14, sway: 0.07, slip: 0.04, twist: 0.08, open: 0.17, a: [-0.08, -3, 0.1, 0.07], b: [-0.08, -7, 0.25, -0.17], hand: ["swat", "punch"],
    then: { at: 0.32, hit: 0.14, surge: 0.16, sway: -0.07, slip: -0.04, twist: -0.08, open: -0.07, a: [0.25, 10, -0.1, -0.1], b: [0.08, 4, -0.1, 0.07], hand: ["punch", "hold"] } },
  // Wrung round by the shoulders.
  twist: { dur: 0.5, hit: 0.17, surge: 0.07, sway: 0.25, slip: 0.06, twist: 0.40, open: 0.06, a: [0.14, 8, 0.35, 0.29], b: [-0.08, -3, 0.5, 0.31], hand: ["punch", "ride"] },
  // The defender works out to one side to shed and is hauled back in.
  shed: { dur: 0.7, hit: 0.18, surge: -0.16, sway: 0.18, slip: 0.13, twist: 0.24, open: 0.1, a: [-0.04, 2, 0.3, 0.19], b: [0.18, 8, -0.5, -0.29], hand: ["hold", "club"],
    then: { at: 0.36, hit: 0.15, surge: 0.14, sway: -0.18, slip: -0.1, twist: -0.24, open: -0.06, a: [0.2, 10, -0.3, -0.26], b: [-0.17, -4, 0.45, 0.29], hand: ["wrench", "ride"] } },
  // Thrown down by the pads.
  tug: { dur: 0.5, hit: 0.15, surge: 0.11, sway: 0.20, slip: 0.03, twist: 0.28, open: 0.05, a: [0.09, 6, 0.4, 0.24], b: [0.39, 10, 0.4, 0.29], hand: ["wrench", "swim"] },
  // Rocked across and back.
  rock: { dur: 0.6, hit: 0.16, surge: 0.00, sway: 0.30, slip: 0.08, twist: 0.18, open: 0.02, a: [0.07, 8, 0.2, 0.29], b: [0.05, 4, -0.25, -0.29], hand: ["swat", "slide"],
    then: { at: 0.3, hit: 0.17, surge: 0.07, sway: -0.25, slip: -0.06, twist: -0.16, open: -0.03, a: [0.14, 4, -0.2, -0.26], b: [-0.07, 0, 0.25, 0.26], hand: ["punch", "swim"] } },
  // The defender clubs down on the blocker's shoulder.
  club: { dur: 0.48, hit: 0.16, surge: -0.16, sway: 0.20, slip: 0.08, twist: 0.24, open: 0.08, a: [0.27, 12, 0.3, 0.29], b: [0.13, 4, -0.45, -0.24], hand: ["ride", "club"] },
  // Hands fight for the inside.
  fight: { dur: 0.44, hit: 0.13, surge: 0.09, sway: -0.18, slip: 0.06, twist: -0.20, open: 0.12, a: [-0.05, 6, -0.3, -0.19], b: [0.13, 6, 0.35, -0.22], hand: ["swat", "swim"] },
  // The defender tries to swim over.
  swim: { dur: 0.52, hit: 0.17, surge: -0.11, sway: 0.22, slip: 0.10, twist: 0.28, open: 0.07, a: [0.17, 10, 0.25, 0.22], b: [-0.1, -4, -0.5, -0.29], hand: ["wrench", "swim"] },
  // Out in space: the defender jabs one way and the blocker mirrors.
  mirror: { dur: 0.56, hit: 0.17, surge: -0.07, sway: 0.35, slip: 0.09, twist: 0.20, open: 0.06, a: [0.12, 10, 0.25, 0.26], b: [0.13, 8, -0.35, -0.29], hand: ["slide", "swat"],
    then: { at: 0.3, hit: 0.17, surge: 0.05, sway: -0.28, slip: -0.04, twist: -0.18, open: -0.02, a: [0.17, 8, -0.25, -0.24], b: [0, 4, 0.35, 0.24], hand: ["punch", "hold"] } },
  // The blow that opens the block.
  strike: { dur: 0.3, hit: 0.13, surge: 0.32, sway: 0.18, slip: 0.04, twist: 0.16, open: -0.08, a: [0.2, 8, 0.15, 0.19], b: [-0.36, -10, -0.3, 0.29], hand: ["hold", "hold"] },
  // About to come free: he works out and stays out.
  break: { dur: 0.6, hit: 0.2, surge: -0.18, sway: 0.20, slip: 0.14, twist: 0.28, open: 0.12, a: [0.22, 8, 0.35, 0.24], b: [0.16, 6, -0.55, -0.29], hand: ["hold", "club"] },
};

export const POOLS = {
  drive: ["shove", "twist", "press", "shed", "fight", "shove", "rock", "club"],
  zone: ["shove", "shed", "twist", "fight", "press", "rock", "club", "lock"],
  reach: ["twist", "shed", "fight", "shove", "swim", "press", "rock"],
  down: ["shove", "twist", "tug", "press", "shed", "fight", "rock"],
  double: ["shove", "fight", "press", "twist", "club", "shove", "rock"],
  kick: ["shove", "tug", "twist", "press", "shed", "fight"],
  climb: ["shove", "shed", "twist", "tug", "fight", "swim", "press"],
  stalk: ["mirror", "fight", "shed", "twist", "shove", "swim", "lock"],
  screen: ["shove", "shed", "mirror", "twist", "fight", "club", "tug"],
  draw: ["lock", "twist", "shed", "fight", "press", "rock", "shove"],
};
// What follows the strike, so that even a short hold shows an answer.
export const OPENERS = {
  drive: ["press", "twist", "shed"], zone: ["shed", "twist", "rock"], reach: ["twist", "shed", "fight"], down: ["twist", "press", "tug"],
  double: ["press", "twist", "fight"], kick: ["tug", "twist", "press"], climb: ["shed", "twist", "tug"], stalk: ["mirror", "shed", "twist"],
  screen: ["shed", "mirror", "twist"], draw: ["twist", "shed", "lock"],
};
