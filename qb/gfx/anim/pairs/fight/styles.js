// How each man in a block carries himself, so that neighbouring pairs do
// not look alike. A rusher's style picks the moves he leans on and the
// shape he rushes in; a blocker's picks his base and how he uses his hands.
//
// lean, hip, wide, stag   added to the stance
// half                    how far off the middle of the blocker he works
// cant                    steady tilt of the shoulders
// blade                   steady turn of the chest
// tempo                   step length in time; busy scales the rate of strikes
// flare                   how far the elbows ride out
// shift                   size of the weight shifts between feet

export const RUSH = {
  power: { moves: ["bull", "long", "bull", "rip"], lean: 0.08, hip: -0.03, wide: 0.03, stag: 0.06, half: 0.1, cant: 0.05, blade: 0.05, tempo: 1.05, busy: 0.85, flare: 0.1, shift: 0.8, strikes: ["punch", "punch", "club", "lift"] },
  finesse: { moves: ["swim", "club", "swim", "rip"], lean: -0.08, hip: 0.03, wide: -0.02, stag: 0.02, half: 0.14, cant: 0.12, blade: 0.2, tempo: 0.95, busy: 1.1, flare: 0.3, shift: 1.3, strikes: ["club", "chop", "lift", "club"] },
  speed: { moves: ["speed", "rip", "speed", "club"], lean: 0.02, hip: 0.0, wide: -0.03, stag: 0.1, half: 0.15, cant: 0.12, blade: 0.24, tempo: 0.9, busy: 1.0, flare: 0.15, shift: 1.0, strikes: ["chop", "club", "chop", "punch"] },
  hands: { moves: ["club", "rip", "long", "swim"], lean: -0.05, hip: 0.02, wide: 0.01, stag: -0.02, half: 0.12, cant: 0.08, blade: 0.12, tempo: 0.92, busy: 1.35, flare: 0.35, shift: 1.2, strikes: ["chop", "lift", "club", "punch"] },
};

export const BLOCK = {
  anchor: { lean: 0.05, hip: -0.04, wide: 0.07, stag: 0.0, cant: 0.04, blade: 0.04, tempo: 1.08, busy: 0.8, flare: 0.35, shift: 0.8, strikes: ["punch", "punch", "lift", "chop"], answers: ["stone", "stone", "drive"] },
  mirror: { lean: -0.06, hip: 0.0, wide: 0.03, stag: -0.04, cant: 0.1, blade: 0.1, tempo: 0.88, busy: 1.0, flare: 0.5, shift: 1.4, strikes: ["punch", "chop", "punch", "slip"], answers: ["tug", "drive", "tug"] },
  hands: { lean: -0.1, hip: 0.04, wide: 0.0, stag: 0.06, cant: 0.08, blade: 0.22, tempo: 0.95, busy: 1.35, flare: 0.6, shift: 1.1, strikes: ["punch", "lift", "chop", "punch"], answers: ["stone", "tug", "drive"] },
  mauler: { lean: 0.1, hip: -0.01, wide: 0.05, stag: 0.08, cant: 0.13, blade: 0.16, tempo: 1.0, busy: 1.0, flare: 0.7, shift: 1.1, strikes: ["club", "punch", "lift", "punch"], answers: ["drive", "tug", "stone"] },
};

const EDGE = ["speed", "finesse", "hands", "power", "speed"];
const INSIDE = ["power", "hands", "finesse", "power"];
const BLOCKS = Object.keys(BLOCK);

// `deal` counts the pairs of one snap, so that no two neighbours draw alike.
export function pickStyles(R, edge, deal) {
  const rush = edge ? EDGE : INSIDE, n = deal ? deal.n : Math.floor(R() * 20), o = deal ? deal.o : 0;
  return { b: RUSH[rush[(n + o) % rush.length]], a: BLOCK[BLOCKS[(n * 3 + (o >> 3)) % BLOCKS.length]] };
}
