// What a rep and the second blocker on its rusher tell each other.
// `man` is the rusher in the simulation. One record per rusher:
//   P      the helper's drawn pose, in the pair's yards, or null
//   w      0..1, how firmly the helper has hold of him
//   side   the blocker's side he comes from, +1 left
//   beat   0..1, the pulse of the helper's latest shove
//   on     0..1, how firmly the rusher has a hand on the helper (set by the rep)
//   push   0..1, the pulse of the rusher's shove back (set by the rep)
const mates = new WeakMap();

export function mateOf(man) {
  if (!man || typeof man !== "object") return null;
  let m = mates.get(man);
  if (!m) mates.set(man, (m = { P: null, w: 0, side: 0, beat: 0, on: 0, push: 0 }));
  return m;
}
export const mateNow = (man) => (man && typeof man === "object" ? mates.get(man) || null : null);
export function dropMate(man) { if (man && typeof man === "object") mates.delete(man); }
