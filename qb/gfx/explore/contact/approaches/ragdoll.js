// Active ragdoll: two bodies simulated as point masses with joint
// constraints, PD muscles and capsule collisions. Soft motors steer the
// trunks along the simulation's path and outcome.
import { blockContact } from "./ragdoll/block.js";
import { tackleContact } from "./ragdoll/tackle.js";

export function ragdoll(spec) {
  return spec.kind === "block" ? blockContact(spec) : tackleContact(spec);
}
