// What throwing on the run costs under setup.freeScramble. Called only once
// state.free exists.

export const THROW = {};

// The cost of a throw to `aim` now, or null to keep the engine's own:
// { sd, label, arm, reach, info }. `sd` replaces the moving error, `arm`
// scales ball speed, `reach` scales the farthest he can throw, and `info`
// is kept on state.throwInfo.run.
export function freeThrow(state, aim, typeKey) {
  return null;
}
