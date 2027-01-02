// The timing of a tackle or a sack seen from the quarterback's own helmet,
// shared by his eye (eye.js) and the men who bring him down
// (pairs/takedown/inside.js). The eye starts down with the hit, on the
// curve the camera follows (js/gameday/down-view.js).
import { landsIn, downBy } from "../../../../js/gameday/down-view.js";

// Yards: eye height lying, how far he sinks while he fights, the least he
// stands at meanwhile, how far the eye travels over the ground going down
// (the camera carries itself). Seconds: when after the whistle the game's
// own fall takes over again.
export const EYE = { low: 0.6, sink: 0.1, stand: 1.62, travel: 0, least: 0.55, back: [1.4, 3.2] };

export const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const ease = (v) => { v = sat(v); return v * v * (3 - 2 * v); };
export const lerp = (a, b, w) => a + (b - a) * w;

// When the eye starts down: with the hit.
export const eyeFrom = (D) => D.t0;

// How far down the eye is at `t`, 0..1. `D.seen`, when the camera has laid
// the fall out, puts the eye at the camera's height.
export function eyeFall(D, t) {
  const sack = D.kind === "sack", S = D.seen;
  const lands = S ? S.lands : landsIn(D.t1 - D.t0, sack);
  const d = downBy(t - D.t0, lands, sack);
  return S ? d * clampShare((S.stand - S.low) / Math.max(0.5, S.stand - EYE.low)) : d;
}
const clampShare = (v) => (v < 0.5 ? 0.5 : v > 1.1 ? 1.1 : v);

// Whether this frame is the live view out of the helmet of a quarterback
// who is running or being sacked.
export function fromHelmet(f, s) {
  return !!f && !!s && !!s.qb && f.eyes === s.qb.id && (!!s.qbRunner || (!!f.steadyEye && !!s.tackle && s.tackle.kind === "sack")) && !f.replay && !f.tape && !f.coach && !f.vision && !f.huddle && !f.pacedFall && !f.seek && f.contactReplay === undefined;
}
