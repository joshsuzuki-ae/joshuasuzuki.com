// What a rep and the second blocker on its rusher tell each other.
// `man` is the rusher in the simulation. One record per rusher:
//   P      the helper's drawn pose, in the pair's yards, or null
//   w      0..1, how firmly the helper has hold of him
//   side   the blocker's side he comes from, +1 left
//   beat   0..1, the pulse of the helper's latest shove
//   on     0..1, how firmly the rusher has a hand on the helper (set by the rep)
//   push   0..1, the pulse of the rusher's shove back (set by the rep)
// Also set by the helper:
//   id     the helper's id
//   n      how many shoves he has made, the first being his arrival
//   kind   "hit", "shove", "drive" or "wrench"
//   next   seconds until his next shove lands
//   dir    [x, y], the way he shoves
//   hand   which of his hands (0 left, 1 right) is nearer the quarterback
const mates = new WeakMap();

export function mateOf(man) {
  if (!man || typeof man !== "object") return null;
  let m = mates.get(man);
  if (!m) mates.set(man, (m = { P: null, w: 0, side: 0, beat: 0, on: 0, push: 0, id: null, n: 0, kind: "", next: 0, dir: [0, 1], hand: 0 }));
  return m;
}
export const mateNow = (man) => (man && typeof man === "object" ? mates.get(man) || null : null);
export function dropMate(man) { if (man && typeof man === "object") mates.delete(man); }

// Whether `id` is the helper fitted in beside this rusher's pair, who
// keeps clear of both men himself.
export function fitted(man, id) {
  const m = mateNow(man);
  return !!m && m.id === id && m.P !== null;
}
