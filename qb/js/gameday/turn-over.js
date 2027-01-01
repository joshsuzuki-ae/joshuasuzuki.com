// Which way a defender's hips come round into a backpedal on the measured
// bodies (state.physics === 2). While what he watches is nearly straight
// behind him his head keeps to the shoulder it looks over, though the
// shorter way may be over the other. Hips that took the shorter way then
// swung his face away from what he watches. Into a shuffle or a run the
// long way round would carry his hips through a backpedal at speed, so
// there they keep to the shorter way.

const BEHIND = 2.2; // radians round from his hips, as in createMotion

// `way`: the way his hips are set to go, Math.PI for a backpedal. `swing`:
// how far his hips have to turn. `to`: how far round what he watches is.
// `look`: how far round his head is turned now. All radians to his left.
// Returns the turn his hips take.
export function turnOver(state, way, swing, to, look) {
  if (state.physics !== 2 || way !== Math.PI || Math.abs(to) <= BEHIND || to * look >= 0 || swing * look >= 0) return swing;
  return swing + Math.sign(look) * Math.PI * 2;
}
