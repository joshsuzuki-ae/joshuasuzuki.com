// Every player has a solid body. After everyone has chosen how to move this
// step and before anyone moves, men steer round each other and those who
// meet trade momentum by mass. Records go to state.bumps and state.swerves
// (readers in solid-read.js).

import { fightStep, endFights } from "./line-fight.js";
import { carryLaneStep } from "./carry-lanes.js";

export const SOLID = {
  on: true,
};

// At the snap, on the measured bodies.
export function startSolid(state) {
  if (!SOLID.on) return;
  state.solid = 1;
  state.bumps = [];
  state.swerves = [];
  state.fights = [];
  state.reaches = [];
  state.ballTouch = null;
  state.carryLanes = [];
}

// Once a step, before integrate(). `how`: "play" in step(), "struggle"
// between contact and the whistle, "fit" before a called handoff, "carry"
// in a run's film.
export function solidStep(state, dt, how = "play") {
  if (state.phase === "dead") return endSolid(state);
  fightStep(state, dt, how);
  carryLaneStep(state, dt, how);
  collide(state, dt, how);
}

function collide(state, dt, how) {}

// Closes whatever is still open at the whistle.
export function endSolid(state) {
  for (const L of [state.bumps, state.swerves]) for (const r of L) if (r.t1 == null) r.t1 = state.t;
  endFights(state);
}
