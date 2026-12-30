// Calls this module takes in a world's life (perf/hooks.js lists them).
// world.weight.lean says whether the lighter picture is asked for.
import { FULL } from "../../js/gameday/weight.js";
import { createPace } from "../anim/pace.js";

// Gives one set of players (anim/players.js) its pace. Returns a function
// that takes it away again.
export function attach(players, weight) {
  const core = players && players.core;
  if (!core || !weight || weight === FULL) return () => {};
  const pace = createPace(core, { lean: weight.lean });
  core.pace = pace;
  const stop = weight.on ? weight.on((lean) => { pace.lean = !!lean; }) : () => {};
  return () => { stop(); if (core.pace === pace) core.pace = null; };
}

export function hooks(world) {
  const weight = world && world.weight;
  if (!weight || weight === FULL) return {};
  const on = new Map();
  const off = (b) => { const stop = on.get(b); if (stop) { on.delete(b); stop(); } };
  return {
    part(name, b) { if (name === "players" && b && b.players) { off(b); on.set(b, attach(b.players, weight)); } },
    failed: off,
    freeing: off,
    dispose() { for (const b of [...on.keys()]) off(b); },
  };
}
