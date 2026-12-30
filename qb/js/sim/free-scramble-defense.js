// How the defense and the receivers answer a quarterback the player steers
// under setup.freeScramble. Every hook is called only once state.free exists.

export const DEFEND = {};

// Once a step, after the quarterback has moved.
export function freeDefenseTick(state, dt) {}

// A rusher's step while the ball is held. True when it moved him; false
// leaves him to rushStep. `kit` as for freeCover.
export function freeRush(state, r, dt, kit) {
  return false;
}

// A coverage defender's step while the ball is held, asked before the
// engine's own pursuit of a running QB. `kit`: pursue(state, d, carrier, dt),
// tackleAttempt(state, carrier, d, dive), log(state, kind, text).
export function freeCover(state, d, dt, kit) {
  return false;
}

// A blocker's step.
export function freeBlock(state, b, dt) {
  return false;
}

// A receiver's step in the scramble drill.
export function freeReceiver(state, r, dt) {
  return false;
}

// Where a receiver in the drill is headed, or null for scrambleTarget.
export function freeDrillTarget(state, r) {
  return null;
}

// A coverage defender who brings him down behind the line, or null.
export function freeTackler(state) {
  return null;
}

// The chance a moving QB makes this defender miss behind the line.
export function freeMiss(state, r) {
  return 0.28;
}
