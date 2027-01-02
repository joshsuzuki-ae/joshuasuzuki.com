// The fight inside every held block (state.blocks): two bodies of known
// mass pushing on each other, trading leverage and ground. Recorded in
// state.fights.

export const FIGHT = { on: true };

export function fightStep(state, dt, how) {}

export function endFights(state) {
  for (const f of state.fights) if (f.t1 == null) f.t1 = state.t;
}
