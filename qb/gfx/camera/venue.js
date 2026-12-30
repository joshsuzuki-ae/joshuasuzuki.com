// Fitting replay cameras to the stadium they stand in. Each venue the new
// renderer builds has its own stands, roofs and scenery (stadium.venue).
// Every hook here is optional; null leaves the cameras as they are.

// What the replay director should know of the venue in `world` (the new
// renderer's, with `parts.stadium`, `parts.theme`, `parts.look` and
// `staging`). Null, or an object with any of:
//   clear                    in place of staging.clear (clearance.js)
//   home(home, tape, A)      the side of the field to open from, -1 or 1
//   shot(kind, S, ctx, def)  amends one candidate before it is baked and
//                            returns { S, def } or null to keep it. S is
//                            what def.make(ctx) gave; ctx adds `tape`,
//                            `kind`, `t0` and `t1`.
//   cands(list, beat, kinds, home)   the candidates to try
//   lean(shot, beat, tape)   added to a candidate's score
export function stageFor(world, s) {
  return null;
}
