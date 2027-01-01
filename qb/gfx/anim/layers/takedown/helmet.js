// The timing of a tackle seen from the running quarterback's own helmet,
// shared by his eye (eye.js) and the men who bring him down
// (pairs/takedown/inside.js).

// Yards: eye height lying, how far he sinks while he fights, the least he
// stands at meanwhile, how far the eye travels over the ground going down.
// Seconds: the least the way down takes, and when after the whistle the
// game's own fall takes over again.
export const EYE = { low: 0.5, sink: 0.1, stand: 1.62, travel: 0.3, least: 0.55, back: [1.4, 3.2] };

export const sat = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
export const ease = (v) => { v = sat(v); return v * v * (3 - 2 * v); };
export const lerp = (a, b, w) => a + (b - a) * w;

// When the eye starts down. A short fall starts a little early, so that
// the view has time to come with it.
export const eyeFrom = (D) => Math.max(D.t0, Math.min(D.fallT, D.t1 - EYE.least));

// How far down the eye is at `t`, 0..1. He gathers speed going over.
export function eyeFall(D, t) {
  const from = eyeFrom(D), u = sat((t - from) / Math.max(0.1, D.t1 - from));
  return lerp(u * u, ease(u), 0.65);
}

// Whether this frame is the live view out of a running quarterback's helmet.
export function fromHelmet(f, s) {
  return !!f && !!s && !!s.qb && f.eyes === s.qb.id && !!s.qbRunner && !f.replay && !f.tape && !f.coach && !f.vision && !f.huddle && !f.pacedFall && !f.seek && f.contactReplay === undefined;
}
