// How First Person's broadcast replay ends: the last shot coming to rest,
// and the seconds it may run on past the end of the tape while the hit or
// the catch plays out. fp-replay.js calls these in order.

// Options for replayJob() beyond fp-replay's own, such as `aftermath` and
// `fall`. `world` is the renderer's, `s` the finished state.
export function afterOptions(world, s, frames, { calm }) {
  return {};
}

// Seconds the last shot runs on past the tape's end. The edit may shorten
// that shot on the tape by part of it.
export function tailFor(tape, A, { calm }) {
  return 0;
}

// Amends the last beat before it is shot. `tail` is tailFor()'s answer.
// Whatever is set as beat.tail is how long the shot runs on.
export function endBeat(beat, tape, A, kit, { calm, tail }) {
  if (tail > 0) beat.tail = tail;
  return beat;
}

// Added to the score of a candidate for the last shot.
export function endLean(shot, beat, tape) {
  return 0;
}

// The last shot's own clock: (u) => the second of the baked shot shown `u`
// seconds into it, with `.back(v)` the reverse. Null keeps time as it is.
// `tail` is the seconds the baked shot runs on.
export function endClock(shot, { calm, tail, tape, A }) {
  return null;
}

// Adds to `list` the points the last shot must hold at tape second `t`.
// `stopped` is true for the last sample of a shot with a clock.
export function endPoints(list, shot, tape, A, t, { tail, stopped }) {}

// What the page draws with past the tape's end, made afresh each time it
// is played: fields for picture.draw(). Null plays nothing.
export function afterFrame(world, s, tape, shot) {
  return null;
}
