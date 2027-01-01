// Keeps the trunk of a man stepping backward over his feet on the measured
// bodies (state.physics === 2). The recorded walk backward carries its hips
// up to half a yard behind the spot he is on, while the stepping legs
// (player-steps.js) are set under that spot. Left there, his hips sink to
// reach his feet and are thrown forward and up when he changes gait or is
// brought to rest at the end of a struggle.

// Indices of the points above the hips in a take (captured.js).
const UPPER = [1, 2, 3, 4, 5, 14, 15, 16, 17, 18, 19, 20, 21];

// Moves the trunk of the take `L` so that its hips are over those of the
// pose `P`.
export function overFeet(state, L, P) {
  if (state.physics !== 2) return L;
  const f = P[0] - L[0], r = -L[1];
  L[0] += f;
  L[1] += r;
  for (let n = 0; n < UPPER.length; n++) {
    L[UPPER[n] * 3] += f;
    L[UPPER[n] * 3 + 1] += r;
  }
  return L;
}
