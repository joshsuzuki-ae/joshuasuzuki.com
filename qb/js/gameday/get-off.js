// How a pass rusher comes round onto his path off the snap in a pocket the
// simulation shapes itself (state.pocket). An edge rusher there sets off
// well across his stance and then bends upfield. Braked at the full rate
// he can turn at, he swings past his path and back again, and the foot he
// stands on is dragged round with him. He brakes at half that rate until
// his first block.

const BRAKES = 1; // against the 2 of the full rate

// The share of `alpha` (radians a second each second) a trench man `p`
// brakes a turn with, as the factor in sqrt(factor * alpha * remaining).
// Read off s.blocks so that a replay turns him as the live play does.
export function turnBrake(state, p) {
  if (state.physics !== 2 || !state.pocket || state.phase !== "live" || p.side !== "D" || !p.rush) return 2;
  if (!state.drop || state.t > state.drop.setTime) return 2;
  const blocks = state.blocks;
  if (blocks) for (let i = 0; i < blocks.length; i++) if (blocks[i].on === p.id && state.t >= blocks[i].t0 - 1e-6) return 2;
  return BRAKES;
}
