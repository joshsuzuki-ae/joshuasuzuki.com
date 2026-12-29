// Active ragdoll: two bodies simulated as point masses with joint
// constraints, PD muscles and capsule collisions.
import { blockContact } from "./ragdoll/block.js";
import { tackleContact } from "./ragdoll/tackle.js";

// `variant` selects an experimental driving scheme for comparison:
// "active" (default), "muscles" (internal muscles only) or "limp".
export function ragdoll(spec) {
  const mode = spec.variant || "active";
  return spec.kind === "block" ? blockContact(spec, mode) : tackleContact(spec, mode);
}
